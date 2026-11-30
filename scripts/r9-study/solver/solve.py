#!/usr/bin/env python3
"""Solve each frozen 12-by-12 river subgame with SciPy/HiGHS."""

from __future__ import annotations

import argparse
import json
import math
import sys
import time
from pathlib import Path

import numpy as np
import scipy
from scipy.optimize import linprog


RANGE_SIZE = 12
TOLERANCE = 2e-8


def read_games(path: Path) -> list[dict]:
    rows = [json.loads(line) for line in path.read_text(encoding="utf-8").splitlines() if line]
    if len(rows) != 256:
        raise ValueError(f"Expected 256 payoff matrices, got {len(rows)}")
    for offset, row in enumerate(rows):
        block, index = divmod(offset, 8)
        if row.get("format") != "r9-river-payoff-v1" or row.get("block") != block or row.get("index") != index:
            raise ValueError(f"Unexpected case order or format at row {offset}")
        matrix = np.asarray(row.get("showdown"), dtype=float)
        if matrix.shape != (RANGE_SIZE, RANGE_SIZE):
            raise ValueError(f"{row['id']} must contain a 12x12 showdown matrix")
        if not np.isfinite(matrix).all() or np.any((matrix < 0) & (matrix != -1)) or np.any(matrix > 1):
            raise ValueError(f"{row['id']} contains an invalid showdown value")
        if row.get("legalPairCount") != int(np.count_nonzero(matrix >= 0)):
            raise ValueError(f"{row['id']} legal-pair count does not match its matrix")
        if np.count_nonzero(matrix[0] >= 0) != RANGE_SIZE:
            raise ValueError(f"{row['id']} actual hero does not face all 12 opponent types")
        if np.any(np.all(matrix < 0, axis=0)) or np.any(np.all(matrix < 0, axis=1)):
            raise ValueError(f"{row['id']} contains an unreachable range type")
    return rows


def solve_matrix(raw: list[list[float]]) -> dict:
    """Solve the check/shove versus fold/call game in pot units.

    Each legal type pair is equally likely. The opener may mix between checking
    and shoving for every one of its 12 hand types. After a shove, the responder
    may mix between folding and calling for every one of its 12 hand types.
    """

    share = np.asarray(raw, dtype=float)
    legal = share >= 0
    chance = legal.astype(float) / int(np.count_nonzero(legal))
    checked = chance * share
    fold = chance
    call = chance * (3 * share - 1)
    column_base = checked.sum(axis=0)
    row_base = checked.sum(axis=1)

    # Variables are 12 opener shove frequencies and 12 defender hand values.
    # Each defender value is bounded above by both of its response branches.
    constraints = np.vstack(
        (
            np.column_stack((-(fold - checked).T, np.eye(RANGE_SIZE))),
            np.column_stack((-(call - checked).T, np.eye(RANGE_SIZE))),
        )
    )
    bounds = np.concatenate((column_base, column_base))
    objective = np.concatenate((np.zeros(RANGE_SIZE), -np.ones(RANGE_SIZE)))
    solved = linprog(
        objective,
        A_ub=constraints,
        b_ub=bounds,
        bounds=[(0.0, 1.0)] * RANGE_SIZE + [(None, None)] * RANGE_SIZE,
        method="highs",
    )
    if not solved.success:
        raise RuntimeError(f"LP failed: {solved.message}")

    shove = np.clip(solved.x[:RANGE_SIZE], 0.0, 1.0)
    dual = -np.asarray(solved.ineqlin.marginals, dtype=float)
    fold_probability = np.clip(dual[:RANGE_SIZE], 0.0, 1.0)
    call_probability = np.clip(dual[RANGE_SIZE:], 0.0, 1.0)
    if np.max(np.abs(fold_probability + call_probability - 1.0)) > TOLERANCE:
        raise ArithmeticError("LP dual response probabilities do not sum to one")

    fold_value = column_base + (fold - checked).T @ shove
    call_value = column_base + (call - checked).T @ shove
    best_defense_value = float(np.minimum(fold_value, call_value).sum())
    best_open_value_by_hand = np.maximum(
        row_base,
        ((1.0 - call_probability)[None, :] * fold + call_probability[None, :] * call).sum(axis=1),
    )
    best_open_value = float(best_open_value_by_hand.sum())
    primal_value = float(-solved.fun)
    lp_gap = best_open_value - best_defense_value
    if abs(primal_value - best_defense_value) > TOLERANCE:
        raise ArithmeticError("Primal objective differs from the independently recomputed defender response")
    if lp_gap < -TOLERANCE:
        raise ArithmeticError("Independent best-response bounds are reversed")

    # The first opener hand is the public dealt hand. It is disjoint from every
    # sampled responder hand, so this conditional EV uses exactly 12 outcomes.
    target = share[0]
    target_check = float(np.mean(target))
    target_shove = float(
        np.mean((1.0 - call_probability) + call_probability * (3.0 * target - 1.0))
    )
    return {
        "openerShove": shove.tolist(),
        "responderCall": call_probability.tolist(),
        "gameValuePerPot": primal_value,
        "bestResponseLowerPerPot": best_defense_value,
        "bestResponseUpperPerPot": best_open_value,
        "lpGapPerPot": max(0.0, lp_gap),
        "targetCheckEVPerPot": target_check,
        "targetShoveEVPerPot": target_shove,
        "targetDecisionGapPerPot": abs(target_shove - target_check),
        "targetShoveFrequency": float(shove[0]),
    }


def write_jsonl(path: Path, rows: list[dict]) -> None:
    output = "".join(json.dumps(row, separators=(",", ":"), allow_nan=False) + "\n" for row in rows)
    path.parent.mkdir(parents=True, exist_ok=True)
    if path.exists():
        if path.read_text(encoding="utf-8") != output:
            raise FileExistsError(f"Refusing to replace a different output: {path}")
    else:
        path.write_text(output, encoding="utf-8", newline="\n")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--input", required=True, type=Path, help="JSONL from prepare.mts")
    parser.add_argument("--output", required=True, type=Path, help="Solver output JSONL")
    parser.add_argument("--meta", type=Path, help="Optional run timing and SciPy metadata JSON")
    args = parser.parse_args()

    games = read_games(args.input)
    started = time.perf_counter()
    results: list[dict] = []
    max_gap = 0.0
    for game in games:
        solution = solve_matrix(game["showdown"])
        max_gap = max(max_gap, solution["lpGapPerPot"])
        results.append({
            "format": "r9-river-solution-v1",
            "id": game["id"],
            "block": game["block"],
            "index": game["index"],
            "seed": game["seed"],
            "heroRangeHash": game["heroRangeHash"],
            "opponentRangeHash": game["opponentRangeHash"],
            **solution,
        })
    elapsed = time.perf_counter() - started
    write_jsonl(args.output, results)
    metadata = {
        "format": "r9-river-solver-run-v1",
        "solver": "scipy.optimize.linprog(method=highs)",
        "scipy": scipy.__version__,
        "numpy": np.__version__,
        "cases": len(results),
        "elapsedSeconds": elapsed,
        "maxIndependentBestResponseGapPerPot": max_gap,
        "maxIndependentBestResponseGapChips": max_gap * 100,
        "feasibilityTolerance": "SciPy/HiGHS defaults",
        "ipmOptimalityTolerance": "SciPy/HiGHS defaults",
    }
    if args.meta:
        args.meta.parent.mkdir(parents=True, exist_ok=True)
        encoded = json.dumps(metadata, indent=2, allow_nan=False) + "\n"
        if args.meta.exists():
            if args.meta.read_text(encoding="utf-8") != encoded:
                raise FileExistsError(f"Refusing to replace a different metadata file: {args.meta}")
        else:
            args.meta.write_text(encoded, encoding="utf-8", newline="\n")
    sys.stdout.write(json.dumps(metadata, allow_nan=False) + "\n")


if __name__ == "__main__":
    main()
