#!/usr/bin/env bash
# The ColumnStore image needs a manual "provision" step and ignores MYSQL_DATABASE and
# MYSQL_USER. This does both in the background while the normal start-up runs.
setup() {
    if [[ ! -f /etc/columnstore/container-provisioned ]]; then
        until provision "$(hostname)"; do sleep 5; done
    fi
    until mariadb -e "
        CREATE DATABASE IF NOT EXISTS creditcard_db;
        CREATE USER IF NOT EXISTS 'mlops_user'@'%' IDENTIFIED BY '${MARIADB_PASSWORD}';
        GRANT ALL PRIVILEGES ON creditcard_db.* TO 'mlops_user'@'%';"; do sleep 3; done
    echo "ColumnStore is ready."
}
setup &
exec start-services
