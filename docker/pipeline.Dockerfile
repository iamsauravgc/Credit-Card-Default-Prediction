FROM apache/airflow:2.10.0-python3.12
USER root
# /artifacts becomes a shared volume, which takes its owner from here.
RUN mkdir -p /opt/pipeline /artifacts && chown airflow:0 /opt/pipeline /artifacts
USER airflow
COPY requirements-pipeline.txt /tmp/
# Separate from Airflow's own packages, which pin an older SQLAlchemy.
RUN python -m venv /opt/pipeline \
 && /opt/pipeline/bin/pip install --no-cache-dir -r /tmp/requirements-pipeline.txt
ENV PIPELINE_PYTHON=/opt/pipeline/bin/python
