import json
import os
import pickle
import time
from contextlib import contextmanager
from datetime import datetime, timezone

import joblib
import pandas as pd
import psycopg2
import redis
from fastapi import FastAPI, HTTPException, Query
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from explain import shapley_values
from features import FEATURES

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
WEB_DIR = os.path.join(ROOT, "web")
MODEL_PATH = os.path.join(os.getenv("MODEL_DIR", os.path.join(ROOT, "models")), "model.joblib")

# Off unless switched on. Logged ages and credit limits are readable by anyone who can
# open the page, so a public copy must not keep them. Docker Compose turns it on.
LOG_PREDICTIONS = os.getenv("LOG_PREDICTIONS", "false").lower() == "true"

app = FastAPI(title="Credit Card Default Prediction API")


# --- PostgreSQL prediction log ---
@contextmanager
def pg_cursor():
    conn = psycopg2.connect(
        host=os.getenv("PG_HOST", "localhost"),
        port=os.getenv("PG_PORT", 5432),
        dbname=os.getenv("PG_DB", "mlops_logs"),
        user=os.getenv("PG_USER", "mlops_user"),
        password=os.getenv("PG_PASSWORD", "mlops_pass"),
        connect_timeout=2,
    )
    try:
        with conn, conn.cursor() as cur:
            yield cur
    finally:
        conn.close()


CREATE_LOG = """
    CREATE TABLE IF NOT EXISTS prediction_log (
        id SERIAL PRIMARY KEY, timestamp TIMESTAMP NOT NULL,
        limit_bal FLOAT, age INT, pay_0 INT, pay_2 INT, pay_3 INT,
        bill_amt1 FLOAT, bill_amt2 FLOAT, pay_amt1 FLOAT, pay_amt2 FLOAT,
        prediction INT, probability FLOAT, risk VARCHAR(10)
    )"""


def log_prediction(data: dict, prediction: int, probability: float, risk: str) -> bool:
    try:
        with pg_cursor() as cur:
            cur.execute(CREATE_LOG)
            cur.execute(
                """INSERT INTO prediction_log
                   (timestamp, limit_bal, age, pay_0, pay_2, pay_3, bill_amt1, bill_amt2,
                    pay_amt1, pay_amt2, prediction, probability, risk)
                   VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)""",
                (datetime.now(timezone.utc).replace(tzinfo=None), *(data[f] for f in FEATURES),
                 prediction, probability, risk))
        return True
    except psycopg2.Error as e:
        print(f"Prediction logging error: {e}")
        return False


# The monitoring job reads this table, so make it exist before the first prediction.
if LOG_PREDICTIONS:
    try:
        with pg_cursor() as cur:
            cur.execute(CREATE_LOG)
    except psycopg2.Error as e:
        print(f"Prediction log not ready: {e}")


# --- Model: Redis first, then the copy train.py saves to disk ---
MODEL_KEYS = ("best_model", "scaler", "model_meta", "explain_background")
RELOAD_SECONDS = 15
cache = redis.Redis(host=os.getenv("REDIS_HOST", "localhost"), port=int(os.getenv("REDIS_PORT", 6379)),
                    socket_connect_timeout=2, socket_timeout=5)


def load_from_redis():
    model, scaler, meta, background = cache.mget(MODEL_KEYS)
    if None in (model, scaler, meta, background):
        raise LookupError("Redis has no trained model")
    return {"model": pickle.loads(model), "scaler": pickle.loads(scaler), "meta": json.loads(meta),
            "background": pickle.loads(background), "source": "redis"}


def load_model():
    try:
        return load_from_redis(), None
    except Exception as e:
        reason = f"Redis: {e}"
    try:
        return {**joblib.load(MODEL_PATH), "source": "disk"}, None
    except Exception as e:
        return None, f"{reason}; disk: {e}"


bundle, model_loading_error = load_model()
last_check = time.monotonic()
print(f"Model loaded from {bundle['source']}." if bundle else f"Error loading model: {model_loading_error}")


def refresh_model():
    """Switch to a newly trained model without a restart. Keeps the current one on any failure."""
    global bundle, model_loading_error, last_check
    if time.monotonic() - last_check < RELOAD_SECONDS:
        return
    last_check = time.monotonic()
    try:
        meta = cache.get("model_meta")
        if meta and (bundle is None or json.loads(meta) != bundle["meta"]):
            bundle, model_loading_error = load_from_redis(), None
            print(f"Switched to model version {bundle['meta']['version']}.")
    except Exception as e:
        print(f"Model refresh skipped: {e}")


def require_model():
    refresh_model()
    if bundle is None:
        raise HTTPException(status_code=503, detail="No trained model is available. Run scripts/train.py first.")
    return bundle


class ClientData(BaseModel):
    LIMIT_BAL: float = Field(gt=0, le=1_000_000)
    AGE: int = Field(ge=18, le=100)
    PAY_0: int = Field(ge=-2, le=8)
    PAY_2: int = Field(ge=-2, le=8)
    PAY_3: int = Field(ge=-2, le=8)
    BILL_AMT1: float = Field(ge=-1_000_000, le=2_000_000)
    BILL_AMT2: float = Field(ge=-1_000_000, le=2_000_000)
    PAY_AMT1: float = Field(ge=0, le=2_000_000)
    PAY_AMT2: float = Field(ge=0, le=2_000_000)


@app.post("/predict")
def predict(data: ClientData, log: bool = True):
    """Score a client. The page passes log=false while someone is still editing."""
    b = require_model()
    values = data.model_dump()
    row = b["scaler"].transform(pd.DataFrame([values])[FEATURES])
    score = lambda rows: b["model"].predict_proba(rows)[:, 1]
    exact = float(score(row)[0])
    prediction = int(exact >= b["meta"]["threshold"])
    risk = "HIGH" if prediction else "LOW"
    baseline, pushes = shapley_values(score, row[0], b["background"])
    probability = round(exact, 4)
    return {
        "prediction": prediction,
        "probability_of_default": probability,
        "risk": risk,
        "threshold": b["meta"]["threshold"],
        "baseline": round(baseline, 4),
        "reasons": [{"feature": f, "value": values[f], "push": round(float(p), 4)}
                    for f, p in sorted(zip(FEATURES, pushes), key=lambda t: -abs(t[1]))],
        "logged": LOG_PREDICTIONS and log and log_prediction(values, prediction, probability, risk),
    }


@app.post("/curve")
def curve(data: ClientData):
    """The same client scored at every September repayment status, for the chart. Never logged."""
    b = require_model()
    statuses = list(range(-2, 9))
    rows = pd.DataFrame([{**data.model_dump(), "PAY_0": s} for s in statuses])[FEATURES]
    risks = b["model"].predict_proba(b["scaler"].transform(rows))[:, 1]
    return {"statuses": statuses, "risks": [round(float(r), 4) for r in risks], "threshold": b["meta"]["threshold"]}


@app.get("/history")
def history(limit: int = Query(10, ge=1, le=50)):
    if not LOG_PREDICTIONS:
        raise HTTPException(status_code=404, detail="Logging is turned off on this copy.")
    try:
        with pg_cursor() as cur:
            cur.execute(CREATE_LOG)
            cur.execute("""SELECT timestamp, age, limit_bal, pay_0, probability, risk
                           FROM prediction_log ORDER BY timestamp DESC LIMIT %s""", (limit,))
            rows = cur.fetchall()
    except psycopg2.Error:
        raise HTTPException(status_code=503, detail="The prediction log database is not reachable.")
    return [{"timestamp": t.isoformat() + "Z", "age": a, "limit_bal": lim, "pay_0": p0,
             "probability": p, "risk": k} for t, a, lim, p0, p, k in rows]


@app.get("/model")
def model_info():
    b = require_model()
    return {**b["meta"], "source": b["source"], "logging": LOG_PREDICTIONS}


@app.get("/status")
def status():
    refresh_model()
    return {"status": "available" if bundle else "unavailable", "error": model_loading_error}


# Last, so the API routes above take precedence.
if os.path.isdir(WEB_DIR):
    app.mount("/", StaticFiles(directory=WEB_DIR, html=True), name="web")
