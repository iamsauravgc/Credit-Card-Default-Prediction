import json
import os
import pickle
from datetime import datetime, timezone

import joblib
import mlflow
import mlflow.sklearn
import numpy as np
import redis
from sklearn.ensemble import HistGradientBoostingClassifier, RandomForestClassifier
from sklearn.linear_model import LogisticRegression
from sklearn.metrics import (
    brier_score_loss, classification_report, precision_score, recall_score, roc_auc_score,
)
from sklearn.model_selection import cross_val_predict

from features import FEATURES

os.environ["GIT_PYTHON_REFRESH"] = "quiet"
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))

r = redis.Redis(host=os.getenv("REDIS_HOST", "localhost"), port=int(os.getenv("REDIS_PORT", 6379)))
mlflow.set_tracking_uri(os.getenv("MLFLOW_TRACKING_URI", f"file://{ROOT}/mlruns"))

print("Loading preprocessed data from Redis...")
X_train = pickle.loads(r.get("X_train"))
X_test = pickle.loads(r.get("X_test"))
y_train = np.asarray(pickle.loads(r.get("y_train")))
y_test = np.asarray(pickle.loads(r.get("y_test")))
scaler = pickle.loads(r.get("scaler"))

mlflow.set_experiment("credit_card_default")

# The threshold is the highest one that still catches this share of defaulters in
# cross-validation. It leaves a margin over the 0.65 retraining limit in the DAG.
TARGET_RECALL = 0.70

models = {
    "LogisticRegression": LogisticRegression(max_iter=1000, random_state=42),
    "RandomForest": RandomForestClassifier(
        n_estimators=200, min_samples_leaf=20, random_state=42, n_jobs=4),
    "GradientBoosting": HistGradientBoostingClassifier(
        learning_rate=0.05, max_iter=150, random_state=42),
}

best = None
for name, model in models.items():
    with mlflow.start_run(run_name=name) as run:
        print(f"Training {name}...")
        # Model choice and threshold use training folds only; the test set just reports.
        cv_prob = cross_val_predict(model, X_train, y_train, cv=5, method="predict_proba")[:, 1]
        cv_auc = roc_auc_score(y_train, cv_prob)
        threshold = float(np.floor(np.quantile(cv_prob[y_train == 1], 1 - TARGET_RECALL) * 1000) / 1000)

        model.fit(X_train, y_train)
        y_prob = model.predict_proba(X_test)[:, 1]
        y_pred = (y_prob >= threshold).astype(int)
        metrics = {
            "cv_auc_roc": cv_auc,
            "auc_roc": roc_auc_score(y_test, y_prob),
            "recall": recall_score(y_test, y_pred),
            "precision": precision_score(y_test, y_pred),
            "brier": brier_score_loss(y_test, y_prob),
            "flagged_share": float(y_pred.mean()),
        }
        mlflow.log_params({"model": name, "threshold": threshold, "target_recall": TARGET_RECALL})
        mlflow.log_metrics(metrics)
        # We train these models ourselves; the newer skops default rejects tree models.
        mlflow.sklearn.log_model(model, name, serialization_format="cloudpickle")
        mlflow.log_text(classification_report(y_test, y_pred), f"{name}_classification_report.txt")
        print(f"{name}: " + " | ".join(f"{k} {v:.3f}" for k, v in metrics.items()) + f" | threshold {threshold:.3f}")

        if best is None or cv_auc > best["metrics"]["cv_auc_roc"]:
            best = {"name": name, "model": model, "threshold": threshold,
                    "metrics": metrics, "run_id": run.info.run_id}

print(f"\nBest model by cross-validated AUC: {best['name']}")
print("Registering best model in MLflow Model Registry...")
info = mlflow.register_model(f"runs:/{best['run_id']}/{best['name']}", "CreditCardDefaultModel")
print(f"Model registered: {info.name} version {info.version}")

meta = {
    "name": best["name"],
    "version": str(info.version),
    "threshold": best["threshold"],
    "metrics": {k: round(float(v), 4) for k, v in best["metrics"].items()},
    "base_rate": round(float(np.concatenate([y_train, y_test]).mean()), 4),
    "clients": int(len(y_train) + len(y_test)),
    "test_clients": int(len(y_test)),
    "trained_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
}
# Reference clients that prediction explanations are measured against. Of 200 random
# draws, keep the one whose average score is closest to the whole training set's.
train_prob = best["model"].predict_proba(X_train)[:, 1]
rng = np.random.default_rng(42)
draws = [rng.choice(len(X_train), 100, replace=False) for _ in range(200)]
closest = min(draws, key=lambda d: abs(train_prob[d].mean() - train_prob.mean()))
background = np.asarray(X_train)[closest]

# One atomic write, so the API never picks up a model with another model's metadata.
r.mset({
    "best_model": pickle.dumps(best["model"]),
    "scaler": pickle.dumps(scaler),
    "model_meta": json.dumps(meta),
    "explain_background": pickle.dumps(background),
    "registered_model_name": "CreditCardDefaultModel",
    "registered_model_version": str(info.version),
    "latest_recall": str(best["metrics"]["recall"]),
})
print("Best model, scaler and metadata cached to Redis.")

MODEL_DIR = os.getenv("MODEL_DIR", os.path.join(ROOT, "models"))
os.makedirs(MODEL_DIR, exist_ok=True)
path = os.path.join(MODEL_DIR, "model.joblib")
joblib.dump({"model": best["model"], "scaler": scaler, "meta": meta, "background": background,
             "features": FEATURES}, path)
print(f"Best model saved to {path}.")
