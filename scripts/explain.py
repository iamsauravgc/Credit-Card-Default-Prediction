"""Exact Shapley values for one prediction, in probability points.

With nine features there are only 512 subsets, so every one is evaluated and no
sampling is needed. The values add up to the prediction minus the baseline.
"""
from math import factorial

import numpy as np


def shapley_values(predict, x, background):
    """Return (baseline, values). `predict` maps rows to probabilities."""
    x = np.asarray(x, dtype=float)
    background = np.asarray(background, dtype=float)
    n = x.shape[0]
    masks = np.arange(2 ** n)
    present = (masks[:, None] >> np.arange(n)) & 1

    # For each subset, present features come from the client, the rest from the background.
    rows = np.where(present[:, None, :] == 1, x, background[None, :, :])
    worth = predict(rows.reshape(-1, n)).reshape(len(masks), -1).mean(axis=1)

    sizes = present.sum(axis=1)
    weight = np.array(
        [factorial(k) * factorial(n - k - 1) / factorial(n) for k in range(n)]
    )
    values = np.zeros(n)
    for i in range(n):
        without = masks[present[:, i] == 0]
        values[i] = np.sum(weight[sizes[without]] * (worth[without | (1 << i)] - worth[without]))
    return float(worth[0]), values
