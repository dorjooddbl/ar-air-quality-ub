"""Generate SYNTHETIC survey data to test the analysis pipeline.

Never report these results. Every row carries synthetic=1, and analyze.py prints a warning.
Columns follow survey/questionnaire.md.

    .venv/bin/python analysis/make_synthetic.py --n 20 --out analysis/data/synthetic.csv
"""

import argparse
from pathlib import Path

import numpy as np
import pandas as pd

SEED = 20261209  # fixed (CLAUDE.md)

# Assumed effects in SD units, only to exercise the code paths. Not a prediction.
GROUP_SHIFT = {"num": 0.0, "idx": 0.3, "ar": 0.7}
MASK_P = {"num": 0.35, "idx": 0.45, "ar": 0.6}


def likert(latent, rng, noise=0.8):
    """Latent (SD units) -> 1..7 integer item."""
    x = 4 + 1.2 * latent + rng.normal(0, noise, size=len(latent))
    return np.clip(np.rint(x), 1, 7).astype(int)


def make(n_per_group, groups, seed=SEED):
    rng = np.random.default_rng(seed)
    rows = []
    for g in groups:
        n = n_per_group
        threat = rng.normal(GROUP_SHIFT[g], 1, n)  # perceived threat
        efficacy = rng.normal(GROUP_SHIFT[g] * 0.3, 1, n)
        intention = 0.6 * threat + 0.4 * efficacy + rng.normal(0, 0.6, n)
        df = pd.DataFrame(
            {
                "group": g,
                "scenario": "default",
                "consent": "yes",
                "adult": "yes",
                "age_band": rng.choice(["18-24", "25-34", "35-44", "45-59", "60+"], n, p=[0.5, 0.25, 0.12, 0.1, 0.03]),
                "home_type": rng.choice(["apt", "ger", "house", "other"], n, p=[0.6, 0.2, 0.15, 0.05]),
                "resp_condition": rng.choice(["yes", "no", "na"], n, p=[0.15, 0.8, 0.05]),
                "n95_owned": rng.choice(["yes", "no"], n, p=[0.4, 0.6]),
                "mc_severity": likert(threat + 0.5, rng),
                "mc_mask": likert(efficacy + 0.3, rng),
                "sev1": likert(threat, rng),
                "sev2": likert(threat, rng),
                "sus1": likert(threat * 0.7, rng),
                "sus2": likert(threat * 0.7, rng),
                "reff1": likert(efficacy, rng),
                "reff2": likert(efficacy, rng),
                "seff1": likert(efficacy, rng),
                "seff2": likert(efficacy, rng),
                "int_mask": likert(intention, rng),
                "int_window": likert(intention, rng),
                "int_outdoor": likert(intention, rng),
                "engage1": likert(rng.normal(GROUP_SHIFT[g], 1, n), rng),
                "engage2": likert(rng.normal(0, 1, n), rng),
                "mask_taken": rng.binomial(1, MASK_P[g], n),
                "synthetic": 1,
            }
        )
        rows.append(df)
    out = pd.concat(rows, ignore_index=True)
    out.insert(0, "pid", [f"S{i:03d}" for i in range(1, len(out) + 1)])
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--n", type=int, default=20, help="participants per group")
    ap.add_argument("--groups", default="num,idx,ar")
    ap.add_argument("--out", default="analysis/data/synthetic.csv")
    args = ap.parse_args()
    df = make(args.n, args.groups.split(","))
    Path(args.out).parent.mkdir(parents=True, exist_ok=True)
    df.to_csv(args.out, index=False)
    print(f"wrote {args.out}: {len(df)} rows (SYNTHETIC)")


if __name__ == "__main__":
    main()
