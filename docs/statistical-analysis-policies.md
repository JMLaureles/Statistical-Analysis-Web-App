# Statistical analysis policies

These policies define shared defaults for statistical analyses. A method may use a different convention only when its definition and result metadata state that choice explicitly.

## Missing values

- `null`, `undefined`, empty strings, and the existing normalized tokens `NA`, `N/A`, `null`, `NaN`, and `undefined` are treated as missing. This includes numeric `NaN`, consistent with the shared missing-value helper.
- The default is complete-case handling across all variables selected for one analysis. Excluded observations must be counted and reported as a warning.
- Analyses must not silently impute, coerce, or substitute values. A future method may expose an explicit missing-data strategy, but it must describe that strategy and report its effects.
- Numeric values that are present but non-finite or not numeric are invalid input, not values to coerce. The literal `NaN` token follows the missing-value rule above.

## Variance, quantiles, and ranks

- Sample variance (denominator `n - 1`) is the default for sample-based descriptive and inferential analyses. Population variance (denominator `n`) is used only when explicitly selected and labeled.
- Quantiles use the linearly interpolated Hyndman–Fan Type 7 convention, equivalent to `h = 1 + (n - 1)p`.
- Rank-based methods assign average ranks (midranks) to ties. Methods with tie corrections must apply and disclose the appropriate correction.

## Precision and reporting

- Calculations retain JavaScript double-precision values; round only for display. Machine-readable result values remain unrounded.
- P-values are numeric values in the closed interval `[0, 1]`; never replace a small value with zero due to display rounding. Any formatted threshold (for example, `p < 0.001`) is presentation-only and must preserve the underlying value.
- Report unadjusted p-values unless a multiple-testing adjustment is explicitly applied. Label adjusted values with the procedure used; preserve both raw and adjusted values when both are needed.
- A method reports confidence intervals when they are applicable, using 95% by default and including the confidence level and interval bounds. Any non-default level must be explicit.

## Insufficient data and invalid inputs

- Each method defines its minimum usable sample size and validates it before computation. Insufficient samples are reported as structured validation errors; do not return success-shaped `NaN` or infinite estimates.
- Constant variables are valid for descriptive summaries where defined (for example, variance zero), but methods that require variation must report a structured validation error or an explicit undefined-result warning.
- Variable type incompatibility, unknown variables or parameters, invalid row selections, and malformed values are validation errors. The engine does not silently drop or reinterpret invalid inputs.

## Assumptions and warnings

- Statistical assumptions are method-specific and must be represented in `assumptionChecks`. A failed or untested assumption must not be hidden or automatically trigger a different method.
- Warnings accompany usable results when possible. Conditions that make a result invalid belong in validation errors instead.
- Computation exceptions propagate to the caller; callers must surface them as errors rather than substitute defaults.

## Method-specific disclosure

Every registered method must document its variable roles, minimum sample size, missing-data behavior, variance/quantile/rank convention where relevant, assumption checks, p-value convention, and confidence-interval behavior. Deviations from these defaults must be reflected in the analysis metadata or result warnings.

## Descriptive statistics

- The mean is the arithmetic mean. The median and requested percentiles use Hyndman–Fan Type 7 linear interpolation.
- All observed values tied for the greatest frequency are reported as modes. If every value is unique, the mode is undefined.
- Variance and standard deviation are sample estimates using denominator `n - 1`; they are undefined for fewer than two valid observations.
- Skewness is the adjusted Fisher–Pearson sample skewness, `G1 = sqrt(n(n-1)) / (n-2) * g1`, where `g1` is the moment coefficient using central moments with divisor `n`. It is undefined for fewer than three observations or a constant variable.
- Kurtosis is the unbiased Fisher excess kurtosis, `G2 = (n-1)/((n-2)(n-3)) * ((n+1)g2 + 6)`, where `g2 = m4/m2^2 - 3` uses central moments with divisor `n`. It is undefined for fewer than four observations or a constant variable.
- Descriptive analysis requires at least one valid observation. Undefined metrics are left absent in the machine-readable summary and displayed as “Not defined” with a warning; they are never represented by `NaN` or infinity.
- Missing values are excluded using the shared complete-case rule. For one selected variable, the missing and excluded observation counts are equal. Present non-numeric or non-finite values remain validation errors.

## Correlation

- Correlation uses complete pairs for the selected X and Y variables. Present non-numeric or non-finite numeric values are validation errors, not exclusions. At least three complete pairs are required. A constant selected variable makes correlation undefined and is rejected with a validation error.
- Pearson's product-moment coefficient is `r = Σ((x - mean(x))(y - mean(y))) / sqrt(Σ(x - mean(x))² Σ(y - mean(y))²)`. The calculation scales each variable before centering to reduce overflow while retaining double precision.
- Coefficients within eight machine epsilons of `+1` or `-1` are normalized to that exact boundary to absorb accumulated double-precision roundoff; inference then uses the explicit infinite-limit representation below rather than emitting non-finite numbers.
- Pearson's two-sided test of zero population correlation uses `t = r sqrt((n - 2) / (1 - r²))`, with `n - 2` degrees of freedom. Its p-value is computed from the exact Student-t distribution under the bivariate-normal null model; this inference is not distribution-free. At `r = ±1`, the statistic has the corresponding infinite limit and the p-value is zero; the standardized result represents the limit explicitly rather than storing infinity.
- The Pearson 95% confidence interval uses Fisher's transformation: `z = atanh(r)`, standard error `1 / sqrt(n - 3)`, and interval `tanh(z ± 1.959963984540054 / sqrt(n - 3))`. It is reported only for `n > 3` and `|r| < 1`. It is an approximation relying on the usual bivariate sampling assumptions and is not reported at a perfect sample correlation.
- Spearman's rank coefficient is the Pearson correlation of the two rank vectors. Equal observations receive average (mid-)ranks. Its two-sided p-value uses the Student-t approximation `t = ρ sqrt((n - 2) / (1 - ρ²))`, with `n - 2` degrees of freedom. This is not an exact permutation test; the approximation may be inaccurate for small samples and with tied ranks. A warning is returned for 500 or fewer pairs and whenever ties occur. No confidence interval is currently reported for Spearman's rho.
- Correlation is descriptive association, not evidence of causation. Linear/monotonic form, independent paired observations, and distributional assumptions are not automatically tested. The UI's conventional strength labels are guidance only and are not universal scientific thresholds. A least-squares line is a separate visual reference and does not change Spearman's rank calculation.

## Linear regression

- Simple regression uses one numerical response and one numerical predictor. Multiple regression uses one numerical response and two or more numerical predictors. All selected variables use shared complete-case handling; non-numeric or non-finite present values are validation errors.
- The model is ordinary least squares with an intercept, `y = Xβ + ε`. The design is centered and scaled, then solved using Householder QR decomposition with column pivoting; the implementation does not solve through an inverse of `X'X`. A scale-relative rank tolerance rejects singular and numerically rank-deficient designs rather than returning non-unique coefficients.
- At least one residual degree of freedom is required: `n > k + 1`, where `k` is the predictor count. A constant response or predictor is rejected. Perfect multicollinearity and numerically singular designs are errors. Predictors are never silently removed or transformed.
- The coefficient covariance uses the QR factorization and the homoscedastic OLS error estimate `SSE / (n - k - 1)`. Coefficient tests are two-sided Student-t tests with residual degrees of freedom; coefficient confidence intervals are 95% Student-t intervals. The overall model test compares the fitted model with an intercept-only model using `F = (SSR / k) / (SSE / (n - k - 1))` and the F-distribution survival probability. Coefficient tests and the overall model test answer different questions.
- When residual sum of squares is zero to double-precision tolerance, coefficient standard errors, coefficient tests, and confidence intervals are undefined and omitted with a warning. The model F-statistic is represented as an explicit positive-infinity limit with p-value zero. Degrees of freedom are still reported.
- R-squared is `1 - SSE / SST`; adjusted R-squared is `1 - (1 - R²)(n - 1)/(n - k - 1)`. Residual standard error is `sqrt(SSE / (n - k - 1))`. Regression, residual, and total sums of squares are reported. If their magnitude is outside the JavaScript double range, the table uses an explicit scientific-notation text value rather than emitting infinity or silently underflowing to zero.
- VIF is calculated from the QR-based coefficient covariance and centered predictor sum of squares. Values of 5 or more trigger a heuristic warning only; this threshold is not a universal scientific standard. Rank-deficient predictors are rejected before VIFs are returned.
- Residuals-versus-fitted, residual histogram, and normal Q-Q plots are descriptive diagnostics, not formal proofs of linearity, independence, homoscedasticity, or normality. The Q-Q plot standardizes residuals and deterministically samples at most 2,000 points for display. Assumptions tied to study design are not established by these plots. No automatic transformations, predictor removal, or alternate fitting methods are applied.
- Inference relies on the classical OLS standard-error model; t- and F-based p-values and intervals are not robust to unmodeled heteroscedasticity or dependence. Statistical significance does not establish practical importance or causation.

## Parametric group comparisons

- Independent-group analyses use one numeric outcome and one categorical grouping variable. Variables marked either `category` or `text` may be selected as group labels; observed finite numbers, strings, and booleans are distinct categories. The selected variables use shared complete-case handling; present invalid numeric values are errors. Independent-samples tests require exactly two observed groups, while one-way ANOVA methods require at least three. Every observed group must contain at least two complete observations.
- Paired-samples t-tests require two different numeric measurement columns. The two values are paired at the same dataset row identity; rows with either measurement missing are excluded as incomplete pairs. Pairing is never reconstructed by sorting or by filtering columns independently. At least two complete pairs are required.
- Group means and sample variances use double-precision, scale-normalized accumulation. The reported standard deviations and differences are unrounded; results outside the representable JavaScript number range are reported as computation errors, not coerced or silently omitted.

### Independent and paired t-tests

- Student's pooled-variance independent t-test estimates the common variance as `sp² = ((n1 - 1)s1² + (n2 - 1)s2²)/(n1 + n2 - 2)`. The mean difference is `x̄1 - x̄2`, its standard error is `sp sqrt(1/n1 + 1/n2)`, and `t = (x̄1 - x̄2)/SE` with `n1 + n2 - 2` degrees of freedom. The two-sided p-value and 95% interval use the Student-t distribution. Cohen's d is the mean difference divided by `sp`.
- Welch's independent t-test uses `SE = sqrt(s1²/n1 + s2²/n2)` and Welch-Satterthwaite degrees of freedom `(s1²/n1 + s2²/n2)² / ((s1²/n1)²/(n1 - 1) + (s2²/n2)²/(n2 - 1))`. The p-value and confidence interval use that Student-t reference distribution and its non-integer degrees of freedom. Its reported standardized effect is `d_av`: mean difference divided by `sqrt((s1² + s2²)/2)`. This is a descriptive standardizer, not an equal-variance assumption.
- A paired t-test computes `di = firsti - secondi`, tests `d̄` with `t = d̄/(sd/sqrt(n))` and `n - 1` degrees of freedom, and reports a Student-t 95% interval. The paired effect size is Cohen's `dz = d̄/sd`. If all differences are identical, the sample variance and test are undefined and the calculation is rejected. A Welch comparison may include one zero-variance group if the other group supplies nonzero variance; the result carries a caution warning. Pooled inference is rejected when both groups have zero within-group variance.

### One-way ANOVA

- Ordinary one-way ANOVA uses `SSB = Σ ni(x̄i - x̄)²`, `SSW = Σ(ni - 1)si²`, and `SST = SSB + SSW`. Degrees of freedom are `k - 1` and `N - k`; mean squares are the corresponding sums divided by their degrees of freedom. `F = MSB/MSW` is tested using the F distribution. Eta-squared is `SSB/SST`; omega-squared is `(SSB - (k - 1)MSW)/(SST + MSW)`. Omega-squared is not truncated when negative. A zero within-group sum of squares with differing means is represented as the positive-infinity F limit and `p = 0`; pairwise inference is unavailable in that case.
- Welch's one-way ANOVA uses `wi = ni/si²`, weighted mean `x̄w = Σwi x̄i/Σwi`, and correction `C = 1 + [2(k - 2)/(k² - 1)] Σ[(1 - wi/Σwj)²/(ni - 1)]`. Its statistic is `FW = {Σwi(x̄i - x̄w)²/(k - 1)}/C`, with numerator df `k - 1` and denominator df `(k² - 1)/{3Σ[(1 - wi/Σwj)²/(ni - 1)]}`. Its p-value is from the F distribution with these approximate degrees of freedom. Any zero within-group variance makes the Welch weights undefined and is rejected. Its reported effect is `FW df1/(FW df1 + df2)`, labeled an approximate Welch F-based eta-squared; it is not ordinary ANOVA eta-squared and should not be treated as an interchangeable effect estimate. Descriptive sums of squares may be shown, but are not the test's Welch weighting scheme.

### Post-hoc comparisons

- Pairwise tests run only after an ordinary or Welch ANOVA omnibus p-value is below the fixed `0.05` post-hoc threshold. They answer pair-specific questions and do not replace the omnibus test.
- Ordinary ANOVA uses Tukey-Kramer for unequal group sizes. For a pair, `q = |x̄i - x̄j|/sqrt(MSW(1/ni + 1/nj)/2)`. Adjusted p-values and simultaneous 95% intervals use the studentized-range distribution with `k` groups and `N - k` df.
- Welch ANOVA uses Games-Howell. Each pair uses Welch's pairwise standard error and Satterthwaite df; the studentized-range statistic is `q = sqrt(2)|x̄i - x̄j|/sqrt(si²/ni + sj²/nj)`. Adjusted p-values and simultaneous 95% intervals use that pair-specific df and the studentized-range distribution.
- The studentized-range CDF is evaluated numerically as a mixture of the normal-range distribution over a chi-square variance estimate. Fixed Gauss-Legendre quadrature is used for both integrations and critical values are found by bisection. The implementation is checked against SciPy's `studentized_range` and `tukey_hsd` outputs; it is a numerical approximation, not a closed-form exact calculation. Tukey-Kramer and Games-Howell are not run if the corresponding variance estimate or required degrees of freedom are undefined.
- No automatic variance pre-test changes the method selected by the user. Independence and distributional assumptions are not established by the box plot or automatically tested. The UI describes assumptions and reports excluded rows; it does not infer causation from a significant result.

## Nonparametric group comparisons

- Rank methods use the shared complete-case selection and pooled midranks: tied observations receive the average of their occupied ranks. Present non-numeric or non-finite numeric outcomes are validation errors, not exclusions. Grouping variables may be `category` or `text`; each independent group requires at least two complete observations. Mann–Whitney requires exactly two groups; Kruskal–Wallis requires at least three.
- Independent observations and the study design are not tested. Mann–Whitney and Kruskal–Wallis compare rank distributions; they do not universally test medians. A location/median interpretation requires comparable distribution shapes. A significant rank test does not establish practical importance or causation.

### Mann–Whitney U

- For the first group, `U1 = R1 − n1(n1 + 1)/2`; `U2 = R2 − n2(n2 + 1)/2 = n1 n2 − U1`. The displayed test statistic is `min(U1, U2)`; both group-specific U statistics, rank sums, sample sizes, and average ranks are also reported.
- The pooled tie factor is `C = 1 − Σ(t³ − t)/(N³ − N)`, where `t` is each pooled tie-block size. The null mean is `n1 n2/2`, and the tie-adjusted variance is `n1 n2/12 × [(N + 1) − Σ(t³ − t)/(N(N − 1))]`. For the normal approximation, the two-sided statistic uses continuity correction `max(0, |U1 − n1n2/2| − 0.5)/sqrt(variance)` and the standard-normal reference distribution.
- Exact two-sided inference is used only for untied pooled ranks with total `N ≤ 30`. A dynamic-programming rank-sum distribution enumerates the conditional allocations of the pooled ranks; the p-value doubles the smaller tail at the observed minimum U and is capped at one. Exact inference is not used when ties occur. Otherwise the UI identifies the tie-corrected, continuity-corrected normal approximation; it is not labeled exact.
- Rank-biserial correlation is `(U1 − U2)/(n1 n2)`, with positive values indicating that the first group tends to rank higher. It is a probability-of-superiority effect measure, not a standardized mean difference. No confidence interval is currently implemented.

### Wilcoxon signed-rank

- Differences are `first − second` for values from the same dataset row. Rows are never sorted or independently filtered to create pairs. The Wilcox zero convention is used: exact zero differences are excluded before ranking and do not enter either signed-rank sum. Absolute nonzero differences receive pooled midranks; `W+` and `W−` sum ranks for positive and negative differences. The reported two-sided statistic is `min(W+, W−)`.
- Exact two-sided inference enumerates the `2^m` sign assignments for zero-free, untied absolute differences with `m ≤ 20`. The p-value is twice the smaller signed-rank tail, capped at one. If zeros, repeated absolute differences, or a larger nonzero sample are present, inference uses a normal approximation with a 0.5 continuity correction. Its null mean is `Σr/2`; its variance is `Σr²/4`, using midranks. This equals the untied variance `m(m + 1)(2m + 1)/24` minus `Σ(t³ − t)/48` for repeated absolute differences. The approximation is not exact.
- At least two nonzero differences are required; all-zero differences and non-finite paired differences are rejected. The paired rank-biserial effect is `(W+ − W−)/(W+ + W−)`; positive values indicate that the first measurement tends to exceed the second. A location-shift interpretation relies on a reasonably symmetric difference distribution, which is not automatically tested. No confidence interval is currently implemented.

### Kruskal–Wallis and Dunn post-hoc comparisons

- Kruskal–Wallis uses pooled midranks. Its tie factor is `C = 1 − Σ(t³ − t)/(N³ − N)`; `H = [12/(N(N + 1)) × Σ(Ri²/ni) − 3(N + 1)]/C`. The statistic uses a chi-square approximation with `k − 1` degrees of freedom. This is asymptotic; results warn when any group has fewer than five observations. If every observation is tied, the tie-corrected statistic is undefined and rejected.
- The reported H-adjusted epsilon-squared estimator is `(H − k + 1)/(N − k)`, using tie-corrected H. It is not truncated and can be negative in finite samples; it is a descriptive effect estimate and should not be read as a causal effect.
- Dunn comparisons use differences in pooled group mean ranks. The pairwise standard error is `sqrt[N(N + 1)C/12 × (1/ni + 1/nj)]`; the z statistic is the mean-rank difference divided by this standard error, and raw two-sided p-values use the standard-normal distribution without continuity correction. Holm's step-down procedure sorts the raw p-values, multiplies the i-th ordered value by the number of remaining comparisons, caps at one, and enforces monotonic adjusted values.
- Dunn comparisons are run only when the Kruskal–Wallis omnibus p-value is below `0.05`. The table reports raw and Holm-adjusted p-values; no pairwise confidence intervals are currently provided. Dunn's test uses rank-based normal approximations and is not interchangeable with Tukey-Kramer or Games-Howell.
- The average-rank implementation is shared with Spearman correlation. All methods retain full precision internally and round only in the UI.

## Categorical analyses

- Categorical analyses accept variables typed `category` or `text`. A numeric-coded column is selectable only after it has explicitly been marked `category`; a variable still typed `number` is rejected. Category values may be strings, finite numbers in explicitly categorical columns, or booleans; text columns accept strings. Labels are converted to strings and trimmed at both ends; case is preserved, and values with equivalent trimmed string labels (including numeric `1` and string `"1"`) form one category. Observed categories are ordered by first appearance; goodness-of-fit rows follow the expected-list order. Shared missing tokens remain missing and are excluded by complete-case handling. Invalid present category values are validation errors.
- Goodness-of-fit expected labels are entered one per line as `category = probability`. The explicitly selected equal-proportions option instead treats each non-empty line as a category label and assigns equal probabilities. Labels must be unique after trimming. The expected probabilities must be non-negative and sum to one within an absolute tolerance of `1e-10`; all observed labels must be listed, and unobserved expected categories remain in the output with observed count zero. Probabilities are treated as fixed in advance; estimating expected parameters from the sample is not supported.
- The Pearson goodness-of-fit statistic is `χ² = Σ(Oi − Ei)²/Ei`, where `Ei = n pi`. The displayed Pearson residual is `(Oi − Ei)/sqrt(Ei)`. Degrees of freedom are `K+ − 1`, where `K+` is the number of positive-probability categories; no fitted parameters are deducted. A zero-probability category with positive observations is rejected because its contribution is not finite. A zero-probability category with zero observations is retained in the table, contributes neither to the statistic nor the degrees of freedom, and is disclosed. Cohen's `w = sqrt(χ²/n)` is reported as the goodness-of-fit effect size.
- The independence analysis constructs observed counts using complete pairs. Category labels from each selected variable are retained in first-appearance order, including levels found in rows excluded because the other variable is missing; such levels can therefore have zero complete-case margins and remain visible in the output. Pearson expected counts are `Eij = (row total i × column total j)/N`. The statistic sums `(Oij − Eij)²/Eij` over cells with positive expected counts. Degrees of freedom use nonzero margins: `(r − 1)(c − 1)` for `r` positive row margins and `c` positive column margins. Zero-margin categories remain in output but do not contribute to degrees of freedom. Fewer than two positive margins in either dimension makes the test undefined and is rejected.
- Independence-test standardized residuals are simple Pearson residuals `(Oij − Eij)/sqrt(Eij)`, not adjusted residuals. For a 2×2 table, Phi is `sqrt(χ²/N)`; otherwise Cramér's V is `sqrt(χ²/[N × min(r − 1,c − 1)])` using nonzero margins. The minimum positive expected cell frequency and the count and percentage of active cells below 5 are reported, along with whether any is below 1. A warning is shown when more than 20% of active expected cells are below 5 or any is below 1. These common heuristics are not universal guarantees; the method does not merge categories or switch tests.
- Fisher's exact test is available only when both variables have exactly two categories with positive margins. Its two-sided p-value uses the probability-ordering convention: conditional on the observed margins, sum probabilities of all tables whose hypergeometric probability is less than or equal to that of the observed table (with a small floating-point comparison tolerance). Probabilities are evaluated in log space and normalized before summation. No confidence interval is currently reported. The odds ratio is `(a × d)/(b × c)` for the displayed row and column order. A zero numerator with positive denominator is reported as zero; a positive numerator with zero denominator is shown as positive infinity, not a finite estimate; `0/0` is undefined, though tables with zero margins are rejected before this case. Exact inference requires positive row and column margins. An underflowed p-value is warned and represented as zero at JavaScript precision limits.
- Independence and random-sampling assumptions depend on study design and are not established by the table or plots. A significant chi-square or Fisher result indicates evidence against the corresponding null model; it does not establish causation. Fisher's exact test is never substituted automatically for a chi-square analysis. Categorical visualizations cap displayed axes at 30 categories for readability; the result tables retain every category.
