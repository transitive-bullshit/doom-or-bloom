# December 24, 2026 source review

The [baseline export](2026-12-24.json) contains 215 public selections, including 47 featured profiles. The research window began on each selected run's creation date in October, used as a proxy because the previous briefs lacked a review timestamp. The ten fictional test personas are outside the public roster.

Exa searches covered every name or handle and AI futures, progress, risk and timing. Five ranked results per profile formed the initial screen, followed by targeted searches for gaps. Results included indexed X mirrors, interview transcripts, essays and articles. The local Birdclaw archive, bird and xurl were unavailable. Direct FxTwitter requests returned HTTP 403. X links identify original posts by status ID, with UTC dates checked against IDs. The [review ledger](../../../lib/journeys/reviews.json) records screened URLs and approved paraphrases. Coverage is limited to accessible excerpts and transcripts. No audio verification or exhaustive X search was possible. Primary speaker attribution and a concrete claim were required. Indexed publication dates can differ from recording dates. The review date measures the search pass, not complete coverage of a person's writing.

The review adds 193 sources to 187 briefs, including 101 X posts. The other 28 retain the same evidence. [Jacob Coxon](../coxon-persona-2026-12-24.md) is new and excluded from paired estimates. Publisher assets were unavailable through the Cloud proxy, so new non-X bookmarks use the project's local title cards. Existing numerical overrides and one-liners remain unchanged.

For the next pass see the [incremental workflow](../../user-journeys.md#incremental-research-and-map-comparison). Local live snapshots are distinct from public selections. Production import and deployment remain separate.

## Live results

![October and December maps for the featured subset and full simulated cohort](comparison.png)

On December 24 the local runner completed 216 interviews in 15 batches, with 920 accepted answers and 5,729 Jev requests. The project's token rates estimate $19.30 in total, with no outstanding reservations. All 216 selected snapshot digests and embedded briefs matched the expected values. All results have both coordinates. The 215 returning profiles share the same recorded assessment (0.7.5), content (0.4.0-draft) and evaluator (jev-1.13.0) versions as their October 3–22 baseline. These are fresh adaptive interviews. Wording, follow-ups and model output can still vary.

| Paired group | Count | Mean outlook before → after | Mean transformation before → after | Median distance |
| --- | --: | --: | --: | --: |
| All returning | 215 | .563 → .557 | .713 → .733 | .065 |
| Featured subset | 47 | .562 → .551 | .743 → .766 | .071 |
| Evidence added | 187 | .559 → .553 | .717 → .738 | .065 |
| Same sources | 28 | .587 → .580 | .683 → .696 | .054 |

Higher outlook means more optimism. Higher transformation means greater expected change, regardless of whether it is welcome. Jacob Coxon enters at .262 and .902 respectively, outside every paired calculation.

**The clearest pattern is greater expected transformation.** It rose for 134 profiles, fell for 78 and was unchanged for three. Mean movement was +.020 and the median was +.009. The featured subset moved +.022 on average. Overall outlook fell for 113 and rose for 102. Its mean change was −.006, with a median of −.004. Sixty profiles moved by at least .10 on one or both axes.

**Six large moves account for the small decline in average outlook.** The threshold was .230 in Euclidean distance, the upper quartile plus 1.5 interquartile ranges. All six moved toward less optimism. Excluding them leaves mean outlook change at +.0002 and transformation at +.0184. This is a sensitivity check, with every profile retained in the main result. No featured profile crossed the featured group's separate threshold of .200.

| Simulation | Outlook change | Transformation change | What to inspect |
| --- | --: | --: | --- |
| Robin Hanson | −.136 | +.292 | His [December essay](https://www.overcomingbias.com/p/ai-doom-assumes-super-coordination) describes AI descendants pursuing independent priorities. The new simulation foregrounds that long horizon while the old one emphasized gradual economic adoption. |
| Dax Raad | −.278 | +.126 | The new interview withholds a net verdict where the earlier one expected benefits, consistent with his [post about unpredictable effects](https://x.com/thdxr/status/2131402396232212903). |
| @tekbog | −.270 | +.002 | A [warning about institutional knowledge](https://x.com/tekbog/status/2132416171664101543) supplies a concrete workplace risk. The post leaves the eventual outcome open. |
| Petr Baudis | −.254 | −.004 | No evidence changed. The new interview asked an additional overall-impact question. Both runs emphasized a disruptive transition and uncertain safety. |
| Teortaxes | −.176 | +.181 | The [resource competition scenario](https://x.com/teortaxestex/status/2127951930236227785) depends on machine incentives. It is conditional. |
| Victor Taelin | −.197 | −.136 | The [research example](https://x.com/victortaelin/status/2133204685599527294) describes persuasive false progress in one task. Generalization to the broader outlook requires caution. |

**Evidence of a changed timeline can coexist with a modest change on the map.** [Dwarkesh Patel](https://www.dwarkesh.com/p/rsi) explicitly shortened his timeline for automating AI research. His simulation moved +.051 on transformation and −.128 on outlook. Conversely, the Dario Amodei simulation moved +.195 on outlook with almost no transformation change. The old final question elicited concern about the current trajectory, the new one elicited conditional optimism if safeguards improve. Both described serious default risks. These shifts do not establish reversals by the real people.

**Inferred catastrophe risk was broadly stable.** Across the 176 pairs with inferred estimates both times, mean P(doom) increased 0.27 percentage points, median change was about zero and median absolute movement was 1.42 percentage points. The analysis excludes 31 public-statement pairs and eight pairs with at least one missing estimate. No missing value was set to zero.

## Interpretation limits

Resampling the paired profiles 20,000 times with replacement (NumPy seed 20261224) gave 95% percentile intervals of −.017 to +.005 for average outlook change and +.012 to +.028 for transformation. They describe sensitivity to roster composition. The roster is curated, public figures influence each other, and each profile has one fresh simulation. These intervals do not capture model variability or represent public opinion.

The 28 profiles without new evidence moved almost as much on average as the others (.082 versus .084 in distance). The extra mean transformation shift among those with new evidence was +.008. A separate within-group bootstrap spans −.014 to +.030. Source availability is selective, and the unchanged group is small. With two observations per person, there is no reliable calendar trend or causal estimate of the effect of the new evidence.
