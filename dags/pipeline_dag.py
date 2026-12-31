import os
from datetime import datetime, timedelta

import redis
from airflow import DAG
from airflow.operators.bash import BashOperator
from airflow.operators.empty import EmptyOperator
from airflow.operators.python import BranchPythonOperator

# The scripts run in their own environment: Airflow needs older versions of some packages.
PYTHON = os.getenv("PIPELINE_PYTHON", "python3")
SCRIPTS = "/opt/airflow/scripts"

default_args = {
    "owner": "saurav",
    "retries": 1,
    "retry_delay": timedelta(minutes=2),
}


def check_recall_threshold(**context):
    """Pull the latest recall from Redis. Retrain only if it is below 0.65."""
    r = redis.Redis(host=os.getenv("REDIS_HOST", "localhost"), port=6379)
    val = r.get("live_recall")
    if val is None:
        print("No recall found, triggering retrain.")
        return "model_retraining"
    recall = float(val.decode())
    print(f"Latest recall: {recall}")
    return "model_retraining" if recall < 0.65 else "skip_training"


with DAG(
    dag_id="mlops_pipeline",
    default_args=default_args,
    description="MLOps pipeline for credit card default prediction",
    schedule="@weekly",
    start_date=datetime(2025, 1, 1),
    catchup=False,
    max_active_runs=1,
) as dag:
    def script(task_id, name):
        return BashOperator(task_id=task_id, bash_command=f"{PYTHON} {SCRIPTS}/{name}.py")

    # Recreating the tables first keeps weekly runs from loading the same rows twice.
    schema = script("create_schema", "create_schema")
    ingest = script("data_ingestion", "ingest")
    preprocess = script("data_preprocessing", "preprocess")
    train = script("model_training", "train")
    monitor = script("monitoring", "monitor")
    check_recall = BranchPythonOperator(
        task_id="check_recall_threshold",
        python_callable=check_recall_threshold,
    )
    retrain = script("model_retraining", "train")
    skip_training = EmptyOperator(task_id="skip_training")

    schema >> ingest >> preprocess >> train >> monitor >> check_recall >> [retrain, skip_training]
