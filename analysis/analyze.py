"""Analysis for the AR air quality pilot.

    .venv/bin/python analysis/analyze.py --input analysis/data/synthetic.csv --out analysis/output

H1a: protective intention (mean of int_mask, int_window, int_outdoor; Likert 1-7) differs by group.
     Shapiro-Wilk per group + Levene decide: ANOVA (Tukey) | Welch ANOVA (Games-Howell) |
     Kruskal-Wallis (Mann-Whitney, Bonferroni). Effect sizes: eta^2 (bootstrap 95% CI) and
     pairwise Cohen's d with 95% CI.
H1b: mask_taken (0/1). Fisher's exact test of each treatment group vs num, odds ratio + 95% CI.
Also: Cronbach's alpha per construct, manipulation check, engagement (novelty).
Writes report.md and figures to --out. Demo-mode usage data must never be mixed in.
"""

import argparse
from pathlib import Path

import matplotlib

matplotlib.use("Agg")
import matplotlib.pyplot as plt
import numpy as np
import pandas as pd
import pingouin as pg
from scipy import stats
from statsmodels.stats.contingency_tables import Table2x2

SEED = 20261209
ALPHA = 0.05
ORDER = ["num", "idx", "ar"]
LABELS = {"num": "Тоо", "idx": "Өнгөт индекс", "ar": "AR"}
CONSTRUCTS = {
    "intention": ["int_mask", "int_window", "int_outdoor"],
    "severity": ["sev1", "sev2"],
    "susceptibility": ["sus1", "sus2"],
    "response_efficacy": ["reff1", "reff2"],
    "self_efficacy": ["seff1", "seff2"],
    "engagement": ["engage1", "engage2"],
}


def load(path):
    df = pd.read_csv(path)
    n0 = len(df)
    for col in ("consent", "adult"):
        if col in df:
            df = df[df[col].astype(str).str.lower().isin(["yes", "тийм", "1", "true"])]
    df = df[df["group"].isin(ORDER)].copy()
    groups = [g for g in ORDER if g in set(df["group"])]
    df["group"] = pd.Categorical(df["group"], categories=groups, ordered=True)
    for name, items in CONSTRUCTS.items():
        if all(c in df for c in items):
            df[name] = df[items].mean(axis=1)
    return df, groups, n0 - len(df)


def eta2_ci(df, dv, n_boot=2000, seed=SEED):
    """Percentile bootstrap CI for eta^2, resampling within each group."""
    rng = np.random.default_rng(seed)
    samples = [g[dv].to_numpy() for _, g in df.groupby("group", observed=True)]
    vals = []
    for _ in range(n_boot):
        bs = [rng.choice(s, size=len(s), replace=True) for s in samples]
        allv = np.concatenate(bs)
        ss_between = sum(len(b) * (b.mean() - allv.mean()) ** 2 for b in bs)
        ss_total = ((allv - allv.mean()) ** 2).sum()
        vals.append(ss_between / ss_total if ss_total > 0 else 0.0)
    return np.percentile(vals, [2.5, 97.5])


def compare_continuous(df, dv, groups, lines):
    lines.append(f"\n### {dv}\n")
    desc = df.groupby("group", observed=True)[dv].agg(["count", "mean", "std", "median"]).round(2)
    lines.append(desc.to_markdown())

    norm = pg.normality(data=df, dv=dv, group="group")
    lev = pg.homoscedasticity(data=df, dv=dv, group="group")
    all_normal = bool(norm["normal"].all())
    equal_var = bool(lev["equal_var"].iloc[0])
    lines.append(f"\nShapiro-Wilk: " + ", ".join(f"{g}: W={r.W:.3f}, p={r.pval:.3f}" for g, r in norm.iterrows()))
    lines.append(f"Levene: W={lev['W'].iloc[0]:.3f}, p={lev['pval'].iloc[0]:.3f}\n")

    if len(groups) == 2:
        x, y = (df.loc[df.group == g, dv] for g in groups)
        if all_normal:
            t = pg.ttest(x, y, correction=True)
            lines.append(f"Welch t-test: t={t['T'].iloc[0]:.3f}, df={t['dof'].iloc[0]:.1f}, p={t['p_val'].iloc[0]:.4f}")
        else:
            u = pg.mwu(x, y)
            lines.append(f"Mann-Whitney U={u['U_val'].iloc[0]:.1f}, p={u['p_val'].iloc[0]:.4f}, RBC={u['RBC'].iloc[0]:.3f}")
    elif all_normal and equal_var:
        a = pg.anova(data=df, dv=dv, between="group", detailed=False)
        lo, hi = eta2_ci(df, dv)
        lines.append(
            f"One-way ANOVA: F({a['ddof1'].iloc[0]:.0f}, {a['ddof2'].iloc[0]:.0f})={a['F'].iloc[0]:.3f}, "
            f"p={a['p_unc'].iloc[0]:.4f}, η²={a['np2'].iloc[0]:.3f} [95% CI {lo:.3f}, {hi:.3f}] (bootstrap)"
        )
        lines.append("\nPost-hoc Tukey HSD:\n")
        lines.append(pg.pairwise_tukey(data=df, dv=dv, between="group")[["A", "B", "diff", "p_tukey"]].round(4).to_markdown(index=False))
    elif all_normal:
        a = pg.welch_anova(data=df, dv=dv, between="group")
        lo, hi = eta2_ci(df, dv)
        lines.append(
            f"Welch ANOVA: F({a['ddof1'].iloc[0]:.0f}, {a['ddof2'].iloc[0]:.1f})={a['F'].iloc[0]:.3f}, "
            f"p={a['p_unc'].iloc[0]:.4f}, η²={a['np2'].iloc[0]:.3f} [95% CI {lo:.3f}, {hi:.3f}] (bootstrap)"
        )
        lines.append("\nPost-hoc Games-Howell:\n")
        lines.append(pg.pairwise_gameshowell(data=df, dv=dv, between="group")[["A", "B", "diff", "pval"]].round(4).to_markdown(index=False))
    else:
        k = pg.kruskal(data=df, dv=dv, between="group")
        h = float(k["H"].iloc[0])
        n, kk = len(df), len(groups)
        eps2 = (h - kk + 1) / (n - kk)  # eta^2_H (Tomczak & Tomczak, 2014)
        lines.append(f"Kruskal-Wallis: H({k['ddof1'].iloc[0]:.0f})={h:.3f}, p={k['p_unc'].iloc[0]:.4f}, η²_H={eps2:.3f}")
        lines.append("\nPost-hoc Mann-Whitney (Bonferroni):\n")
        pw = pg.pairwise_tests(data=df, dv=dv, between="group", parametric=False, padjust="bonf")
        lines.append(pw[["A", "B", "U_val", "p_unc", "p_corr"]].round(4).to_markdown(index=False))

    # Cohen's d with CI for every pair, regardless of the test above.
    lines.append("\nCohen's d (95% CI):\n")
    rows = []
    for i, a_ in enumerate(groups):
        for b_ in groups[i + 1:]:
            x = df.loc[df.group == b_, dv]
            y = df.loc[df.group == a_, dv]
            d = pg.compute_effsize(x, y, eftype="cohen")
            ci = pg.compute_esci(stat=d, nx=len(x), ny=len(y), eftype="cohen")
            rows.append({"pair": f"{b_} vs {a_}", "d": round(d, 3), "CI low": round(ci[0], 3), "CI high": round(ci[1], 3)})
    lines.append(pd.DataFrame(rows).to_markdown(index=False))


def compare_binary(df, groups, lines):
    lines.append("\n## H1b: маск авсан эсэх (mask_taken)\n")
    tab = df.groupby("group", observed=True)["mask_taken"].agg(["count", "sum", "mean"]).rename(
        columns={"count": "n", "sum": "took", "mean": "share"}
    )
    lines.append(tab.round(3).to_markdown())
    ref = groups[0]
    comps = [g for g in groups if g != ref]
    lines.append(f"\nFisher's exact test, each group vs `{ref}` (Bonferroni ×{len(comps)}):\n")
    rows = []
    for g in comps:
        a = int(df.loc[df.group == g, "mask_taken"].sum())
        b = int((df.group == g).sum()) - a
        c = int(df.loc[df.group == ref, "mask_taken"].sum())
        d = int((df.group == ref).sum()) - c
        table = np.array([[a, b], [c, d]])
        _, p = stats.fisher_exact(table)
        t2 = Table2x2(table + 0.5 if (table == 0).any() else table)  # Haldane correction for zero cells
        lo, hi = t2.oddsratio_confint()
        rows.append(
            {"group": g, "OR": round(t2.oddsratio, 3), "CI low": round(lo, 3), "CI high": round(hi, 3),
             "p": round(p, 4), "p (Bonferroni)": round(min(1, p * len(comps)), 4)}
        )
    lines.append(pd.DataFrame(rows).to_markdown(index=False))


def plots(df, groups, out):
    fig, ax = plt.subplots(figsize=(5, 4))
    data = [df.loc[df.group == g, "intention"] for g in groups]
    ax.boxplot(data, tick_labels=[LABELS[g] for g in groups], showmeans=True)
    rng = np.random.default_rng(SEED)
    for i, d in enumerate(data, start=1):
        ax.scatter(i + rng.uniform(-0.12, 0.12, len(d)), d, s=12, alpha=0.5, color="0.3")
    ax.set_ylabel("Хамгаалах зорилго (1–7)")
    ax.set_ylim(0.5, 7.5)
    fig.tight_layout()
    fig.savefig(out / "intention_by_group.png", dpi=200)
    plt.close(fig)

    fig, ax = plt.subplots(figsize=(5, 4))
    share = df.groupby("group", observed=True)["mask_taken"].mean()
    ax.bar([LABELS[g] for g in groups], [share[g] for g in groups], color="0.5")
    ax.set_ylabel("Маск авсан хувь")
    ax.set_ylim(0, 1)
    fig.tight_layout()
    fig.savefig(out / "mask_taken_by_group.png", dpi=200)
    plt.close(fig)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--input", required=True)
    ap.add_argument("--out", default="analysis/output")
    args = ap.parse_args()
    out = Path(args.out)
    out.mkdir(parents=True, exist_ok=True)

    df, groups, dropped = load(args.input)
    synthetic = "synthetic" in df and df["synthetic"].fillna(0).astype(int).any()
    lines = ["# Шинжилгээний тайлан\n"]
    if synthetic:
        banner = "**ЗОХИОМОЛ ӨГӨГДӨЛ. Эдгээр үр дүнг тайланд хэзээ ч бүү оруул.**"
        lines.append(banner + "\n")
        print("WARNING: synthetic data, do not report these results")
    lines.append(f"Оролт: `{args.input}` · хамрагдсан: {len(df)} · хассан (зөвшөөрөлгүй/18-аас доош/бүлэггүй): {dropped}")
    lines.append(f"Бүлгүүд: {', '.join(groups)}\n")

    lines.append("## Найдвартай байдал (Cronbach's α)\n")
    rel = []
    for name, items in CONSTRUCTS.items():
        if all(c in df for c in items):
            a, ci = pg.cronbach_alpha(data=df[items])
            rel.append({"construct": name, "items": len(items), "alpha": round(a, 3), "CI low": round(ci[0], 3), "CI high": round(ci[1], 3)})
    lines.append(pd.DataFrame(rel).to_markdown(index=False))

    lines.append("\n## H1a: хамгаалах зорилго")
    compare_continuous(df, "intention", groups, lines)

    lines.append("\n## Манипуляцийн шалгалт")
    for dv in ("mc_severity", "mc_mask"):
        if dv in df:
            compare_continuous(df, dv, groups, lines)

    lines.append("\n## Оролцоо, шинэлэг байдал (novelty)")
    if "engagement" in df:
        compare_continuous(df, "engagement", groups, lines)

    if "mask_taken" in df:
        compare_binary(df, groups, lines)

    plots(df, groups, out)
    lines.append("\n![](intention_by_group.png)\n\n![](mask_taken_by_group.png)\n")
    (out / "report.md").write_text("\n".join(lines) + "\n", encoding="utf-8")
    print(f"wrote {out / 'report.md'}")


if __name__ == "__main__":
    main()
