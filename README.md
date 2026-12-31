# Credit Risk Predictor

Estimates how likely a credit card client is to miss next month's payment, explains each score, and runs the pipeline behind it: loading, checks, training, serving and monitoring.

![The score page: a risk curve across September repayment statuses. Two months late means a 68% risk of missing the next payment](docs/screenshot.png)

**Live demo:** [credit-risk-predictor-delta.vercel.app](https://credit-risk-predictor-delta.vercel.app). It runs the page and the current model, and it does not store what you enter. The first visit after a quiet spell can take up to about 20 seconds while the server wakes up; after that it responds in about a second.

The [first version](https://credit-card-prediction.streamlit.app) is a Streamlit app using the earlier logistic regression model, so its scores differ from the ones described here.

## Run it

You need Docker with Compose 2.24 or later, and about 6 GB of free memory.

```bash
docker compose up -d --build
```

| Page | Address | Sign-in |
|---|---|---|
| Score page | http://localhost:8000 | none |
| Airflow | http://localhost:8080 | `admin` / `admin` |
| MLflow | http://localhost:5000 | none |

The score page works as soon as the command finishes, using a model saved in the repo. Airflow then runs the pipeline and the page switches to the newly trained model by itself.

All pages are reachable only from your own computer. To change the default passwords, copy `.env.example` to `.env` before the first start.

**Only want the score page?** With [uv](https://docs.astral.sh/uv/) installed, this runs it without Docker. Scores are not kept.

```bash
uv run --no-project --with-requirements requirements-api.txt uvicorn api:app --app-dir scripts --port 8000
```

## How it works

```mermaid
flowchart LR
  X[Spreadsheet] --> I[Load] --> C[Check and split] --> T[Train] --> M[Monitor]
  I <--> DB[(MariaDB ColumnStore)]
  T --> ML[MLflow]
  T --> R[(Redis)]
  R --> A[FastAPI] --> W[Score page]
  A --> P[(PostgreSQL log)] --> M
  M -->|recall below 0.65| T
```

Airflow runs this every week.

| Step | Script | What it does |
|---|---|---|
| Load | [create_schema.py](scripts/create_schema.py), [ingest.py](scripts/ingest.py) | Rebuilds a star schema and loads 30,000 clients |
| Check | [preprocess.py](scripts/preprocess.py) | Tests ten data rules with Great Expectations, then splits and scales |
| Train | [train.py](scripts/train.py) | Compares three models in cross-validation, records each in MLflow, and publishes the best |
| Serve | [api.py](scripts/api.py), [explain.py](scripts/explain.py) | Scores clients, explains each score and logs it |
| Monitor | [monitor.py](scripts/monitor.py) | Compares logged clients with the original data using Evidently |

## Results

Measured on 6,000 clients held out from training. In the full data, 22% of clients missed the payment.

| Model | AUC | Recall | Precision |
|---|---|---|---|
| **Gradient boosting (used)** | **0.771** | **0.68** | **0.39** |
| Random forest | 0.770 | 0.67 | 0.39 |
| Logistic regression | 0.706 | 0.68 | 0.33 |

So of 100 clients it flags, about 39 miss the payment, and it catches 68 of every 100 who do.

## Design choices

- **No oversampling.** Balancing the training data with SMOTE made predicted risks average about twice the real rate. Training on the data as it is keeps them close to it, and the threshold handles the imbalance.
- **The threshold is chosen, not assumed.** It is the highest one that catches 70% of missed payments in cross-validation. Training saves it with the model, so the API and monitoring use the same number.
- **Explanations are exact.** With nine inputs there are only 512 combinations, so the Shapley values are calculated in full. They always add up to the score.

## API

| Endpoint | Returns |
|---|---|
| `POST /predict` | Probability, decision, threshold and the reasons. Add `?log=false` to skip logging |
| `POST /curve` | The same client's risk at every September repayment status, for the chart. Never logged |
| `GET /history` | Latest logged scores, when logging is on |
| `GET /model` | Model version, threshold and test results |
| `GET /status` | Whether a model is loaded |

Interactive docs are at http://localhost:8000/docs.

To copy the drift reports out of Docker:

```bash
docker compose cp airflow:/artifacts/reports ./reports
```

## Built with

Airflow, MLflow, Great Expectations, Evidently, scikit-learn, FastAPI, MariaDB ColumnStore, PostgreSQL, Redis and Docker Compose. The page is plain HTML, CSS and JavaScript.

The live demo runs on Vercel from `index.py`, `pyproject.toml` and `vercel.json`. The Streamlit version uses only `scripts/app.py`, `requirements.txt` and the two `.pkl` files in `models/`.

## Limits

- **The data is from one place and time.** It covers card clients in Taiwan in 2005, and age is one of the inputs.
- **Live accuracy can't be measured.** Nobody reports which scored clients really missed a payment. The recall behind the retraining rule comes from the original data, including clients used in training, so it looks better than it should.
- **Failed data checks are reported but don't stop the pipeline.**
- **There are no automated tests yet.**
- **The page has no sign-in.** The Docker setup logs scores and lists recent ages and credit limits, so it is only reachable from your own computer. Everywhere else logging is off unless `LOG_PREDICTIONS=true` is set.

## Data

[Default of Credit Card Clients](https://archive.ics.uci.edu/dataset/350/default+of+credit+card+clients), UCI Machine Learning Repository, by I-Cheng Yeh.
