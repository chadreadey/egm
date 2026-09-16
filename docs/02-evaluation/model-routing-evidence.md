# Model-routing evidence: LLM vendors for screening and classification

**Date:** September 14, 2026. **Method:** one research agent, instructed to fetch primary sources and official pricing pages and to answer nothing from memory. Basis for ADR-024. Sn = sensitivity/recall, Sp = specificity, Pr = precision, ZS = zero-shot, H2H = OpenAI vs Anthropic compared in the same paper.

## Studies

| Study | Models | Task / data | Key metrics | ZS | H2H |
|---|---|---|---|---|---|
| [Guo 2024, JMIR](https://www.jmir.org/2024/1/e48996) | GPT-3.5/GPT-4 API | T/A; 6 reviews, >24k abstracts | Acc 0.91; Sn(incl) 0.76; Sp 0.91 | Y | No |
| [Khraisha 2024, RSM](https://pubmed.ncbi.nlm.nih.gov/38484744/) | GPT-4 | T/A, full-text, extraction | T/A "none to moderate" after chance adjustment | tuned | No |
| [Dennstädt 2024, Syst Rev](https://pmc.ncbi.nlm.nih.gov/articles/PMC11180407/) | FlanT5, OpenHermes, Mixtral, Platypus2 | T/A; 10 datasets, 44,055 pubs | Mixtral Sn 81.9%/Sp 75.2%; others Sn 94–98%/Sp 19–38% | Y | No |
| [Tran 2024, Annals](https://pubmed.ncbi.nlm.nih.gov/38768452/) | GPT-3.5 Turbo | T/A; 5 SRs, 22,665 citations | Balanced rule Sn 81.1–96.5%/Sp 25.8–80.4%; sensitive rule Sn 94.6–99.8%/Sp 2.2–46.6% | Y | No |
| [Cao 2024 medRxiv](https://www.medrxiv.org/content/10.1101/2024.06.01.24308323v1) / [2025 Annals](https://doi.org/10.7326/annals-24-02189) | GPT-4-0125 (optimised), GPT-3.5, Gemini Pro, Claude-3.5 | T/A; 10 SRs, 48,425 citations | Optimised Sn 97.7%/Sp 85.2%; **ZS Sn 49.0%**; Claude-3.5 and GPT-4 "similar" (per-model numbers paywalled) | both | Yes |
| [Krag 2024 medRxiv](https://www.medrxiv.org/content/10.1101/2024.10.01.24314702v1) | GPT-4o, GPT-4T, GPT-3.5, Claude 3 Opus/Sonnet/Haiku | T/A + design/feature characterisation; 500+500 abstracts | Inclusion: GPT-4o/4T/Claude3-Opus acc 97–98%, Sn 33–50%; feature Sp GPT-4o 98%, GPT-4T >99% vs 33–93% others; all >95% acc on manuscript type | Y | Yes |
| [Sanghera 2025, JAMIA](https://pmc.ncbi.nlm.nih.gov/articles/PMC12012331/) | gpt-4o-2024-05-13, GPT-4T, GPT-3.5T, claude-3-5-sonnet-20240620, Gemini 1.5 Pro, Llama 3 70B | T/A; 23 Cochrane reviews, 119,695 records | GPT-4o Sn 0.904/Pr 0.038; Claude 3.5 Sn 0.823/Pr 0.096; ensembles Sn 1.0 at Pr ≤0.458 | Y | Yes |
| [Oami 2025, RSM](https://pmc.ncbi.nlm.nih.gov/articles/PMC12657656/) | GPT-4o, Gemini 1.5 Pro, Claude 3.5 Sonnet, Llama 3.3 70B | T/A; 16,639 citations | GPT-4o Sn 0.85/Sp 0.97; Claude Sn 0.94/Sp 0.80 | Y | Yes |
| [Insuk 2025, J Med Syst](https://pubmed.ncbi.nlm.nih.gov/40906005/) | ChatGPT-4o, Claude 3.5 Sonnet | T/A + full text; obstetrics | T/A acc Claude 0.945 vs GPT 0.914; F1 0.372 vs 0.276; human 0.959/0.385 | n/s | Yes |
| [Nawrath 2026, Information](https://doi.org/10.3390/info17050501) | GPT-4.1, Claude 3.5 Sonnet, Gemini 2.0 Flash, DeepSeek V3, Mistral Large | T/A; 500 records, 1.6% prevalence | GPT-4.1 = Claude 3.5: Sn 0.875/Sp 0.876; Gemini Sn 1.00/Sp 0.858 | Y | Yes |
| [Huotala 2025, SESR-Eval](https://arxiv.org/abs/2507.19027) | o3-mini, GPT-4o, GPT-4.1(+mini/nano), Claude 3.7 Sonnet, DeepSeek R1, Llama 4, Ministral | T/A; 34,528 records, 24 SE reviews | Claude 3.7 acc 0.89/recall 0.46/F1 0.51; GPT-4o 0.84/0.66/0.50; **between-review variance > between-model** | Y | Yes |
| [Cifuentes-González 2026, Ophthalmol Sci](https://pmc.ncbi.nlm.nih.gov/articles/PMC13485612/) | fine-tuned GPT-4o, GPT-4o, Claude Sonnet 3.5 | T/A; 1,030 abstracts | GPT-4o AUC 0.805, Sn 63.2%; Claude AUC 0.669, Sn 34.6%, Sp 99.3% | Y | Yes |
| [Godhwani 2025, OLIVER](https://arxiv.org/abs/2512.20022) | gpt-5, gpt-5-mini/nano, gpt-4o-mini, Claude Sonnet/Haiku (version unstated), grok-4-fast, Gemini Flash | T/A; 821 + 7,741 abstracts | Review 1: gpt-5 Sn 57.1%/Sp 94.9%; gpt-5-mini Sn 80.6%/Pr 47.8%; Claude Sonnet Sn 31.4%/Sp 97.1%; actor–critic improved calibration | Y | Yes |
| [Fagerberg 2026, Cochrane ESM](https://pmc.ncbi.nlm.nih.gov/articles/PMC13073229/) | GPT-5, GPT-5 mini (effort=medium), Gemini 2.5 Pro/Flash | T/A; 790 refs, 10 repeats | Batch 100: GPT-5 Sn 0.97/Sp 0.98; GPT-5 mini 0.99/0.96; Gemini 2.5 Pro 1.00/0.95 | Y | No |
| [Vivekanantha 2025](https://pmc.ncbi.nlm.nih.gov/articles/PMC12669451/) | GPT-5 (effort unstated) | T/A; 3 orthopaedic SRs | Sn 94.1–100%; Sp 98.2–100%; $1.32–3.73/review | Y | No |
| [Liu 2025 DFSL](https://arxiv.org/abs/2512.11261) | GPT-4.1-mini → GPT-4.1 | T/A; 10 SRs | F1: ZS 0.458, few-shot 0.508, dynamic few-shot 0.552, two-stage 0.563 | both | No |
| [Nagao 2026, Am J Perinatol](https://pubmed.ncbi.nlm.nih.gov/41713863/) | ChatGPT-4o, ChatGPT-5, Claude 3.5 Sonnet | RoB 2 judgement; 180 RCTs | Overall agreement GPT-5 60–62% (κ 0.36–0.40); GPT-4o 45%; Claude 43% | n/s | Yes |
| [Cochrane/Campbell/JBI/CEE 2025](https://pmc.ncbi.nlm.nih.gov/articles/PMC12603384/) | — | Position statement | Human oversight required; no vendor endorsement | — | — |
| [LLM4SCREENLIT 2025](https://arxiv.org/html/2511.12635v1) | — | Reporting guidance | Report Lost Evidence (1−recall), MCC/WMCC, confusion matrices | — | — |

Not found: any study of an outcome-domain × study-design matrix or of gap-claim precision; any screening study using Claude Sonnet 4.x/5 or sweeping reasoning effort; any [SYNERGY](https://github.com/asreview/synergy-dataset)-based OpenAI-vs-Anthropic comparison.

## Cost and limits (all read 2026-09-14; re-read before any cost claim)

| Model | Input / cached / output per 1M | Context / max output | Reasoning | Source |
|---|---|---|---|---|
| gpt-5 | $1.25 / $0.125 / $10 | 400K / 128K | minimal, low, medium, high; page labels it "previous model" | [model](https://developers.openai.com/api/docs/models/gpt-5), [pricing](https://developers.openai.com/api/docs/pricing) |
| gpt-5-mini | $0.25 / $0.025 / $2 | 400K / 128K | supported | [model](https://developers.openai.com/api/docs/models/gpt-5-mini) |
| gpt-4.1 | $2 / $0.50 / $8 | 1,047,576 / 32,768 | none | [model](https://developers.openai.com/api/docs/models/gpt-4.1) |
| gpt-4.1-mini | $0.40 / $0.10 / $1.60 | 1,047,576 / 32,768 | none | [model](https://developers.openai.com/api/docs/models/gpt-4.1-mini) |
| claude-sonnet-5 | $2 / $0.20 / $10 | 1M / 128K | adaptive thinking; effort default `high` | [model](https://platform.claude.com/docs/en/models/sonnet-5/overview), [pricing](https://platform.claude.com/docs/en/about-claude/pricing) |
| claude-haiku-4-5-20251001 | $1 / $0.10 / $5 | 200K / 64K | manual `budget_tokens` (min 1,024); no effort param | [model](https://platform.claude.com/docs/en/models/haiku-4-5/overview) |

Both vendors bill reasoning as output tokens: OpenAI reasoning tokens "are billed as output tokens" ([guide](https://developers.openai.com/api/docs/guides/reasoning)); Anthropic thinking tokens "are billed as output tokens, even when the thinking text isn't returned" ([docs](https://platform.claude.com/docs/en/build-with-claude/thinking)). Both offer 50% batch discounts.

## Reasoning effort

Vendor guidance: OpenAI's cookbook warns that "minimal reasoning performance can vary more drastically depending on prompt than higher reasoning levels" ([guide](https://developers.openai.com/cookbook/examples/gpt-5/gpt-5_prompting_guide)); Anthropic says `low` effort brings "significant token savings with some capability reduction" and suits "high-volume or latency-sensitive workloads" on Sonnet 5 ([effort](https://platform.claude.com/docs/en/build-with-claude/effort)). Independent: GPT-5 Intelligence Index minimal 44 / low 64 / medium 67 / high 68 at a 23× token spread ([Artificial Analysis](https://artificialanalysis.ai/articles/gpt-5-benchmarks-and-analysis)); on a knowledge-expression task nine model-effort combinations clustered at F1 0.400–0.484, Claude Opus 4.6 best at *low* ([Giordano 2026](https://arxiv.org/abs/2605.26937)); on automated scoring higher effort helped but GPT-5.4 nano/mini with no reasoning gave the best cost-performance ([Frohn 2026](https://arxiv.org/abs/2604.26954)); longer reasoning degraded Claude and o-series on distractor tasks ([Gema 2025](https://arxiv.org/abs/2507.14417), Anthropic-led). No screening study varies effort or Claude thinking on/off.

## Verdict

The published evidence does not support choosing OpenAI over Anthropic, or the reverse. It is mostly GPT-4-era, and the eight head-to-heads flip direction: Claude 3.5 was more sensitive than GPT-4o (Oami), less sensitive (Sanghera, Cifuentes, OLIVER), identical to GPT-4.1 (Nawrath), and "similar" (Cao). Prompt, threshold and review shape move metrics far more than vendor: Sn 49% → 97.7% by prompt optimisation (Cao); Sp 25.8% → 80.4% by decision rule (Tran); F1 0.458 → 0.563 by prompting (DFSL); between-review variance exceeds between-model variance (SESR-Eval). GPT-5-era screening results (Fagerberg, Vivekanantha) are OpenAI/Gemini-only; nothing tests Sonnet 4.5/5. No paper measures gap-claim precision, and inclusion precision collapses at scale under inclusive prompts (Sanghera Pr 0.004–0.096), which is exactly the risk a 0.95 gap-precision target must absorb.

## Routing policy to test, and how to measure it

**Screening (recall-critical):** cheap tier, sensitive prompt, two heterogeneous models with an any-include union: gpt-5-mini (effort medium, as Fagerberg) plus claude-haiku-4-5 or Sonnet 5 at low effort. Two-model screening reached 91% automation at 8% error (Krag) and 99.7% Sn (Fagerberg dual-model). Humans review only the disagreement set.

**Classification (design × outcome):** one mid-tier model with structured output at low/medium effort (Sonnet 5 or gpt-5). Krag found >95% accuracy on manuscript-type labels but weaker disease-specific labels, so expect outcome-domain to be the harder axis.

**Gap synthesis (precision 0.95):** flag a cell only when the screening union is empty *and* a second high-effort model (Sonnet 5 high or gpt-5 high) independently confirms; require-agreement rules improved calibration in OLIVER. Volume is tiny, so cost is negligible.

**Measure before trusting any of this:** on the gold case, per stage and model, report Lost Evidence (1−Sn), full confusion matrices, MCC/WMCC at FN:FP 10:1, bootstrap CIs (LLM4SCREENLIT); run the variance harness ≥5 repeats per config (Fagerberg used 10); sweep effort (minimal/low/medium vs low/medium/high) and prompt inclusion-bias (none→extreme, as Sanghera); pin snapshot IDs and re-baseline on model change; log cost per 1,000 abstracts. Pick the vendor per stage from those numbers, not from the literature. Ticket: EGM-34.

## Sources (V = vendor-authored)

V: OpenAI [pricing](https://developers.openai.com/api/docs/pricing), [gpt-5](https://developers.openai.com/api/docs/models/gpt-5), [gpt-5-mini](https://developers.openai.com/api/docs/models/gpt-5-mini), [gpt-4.1](https://developers.openai.com/api/docs/models/gpt-4.1), [gpt-4.1-mini](https://developers.openai.com/api/docs/models/gpt-4.1-mini), [reasoning](https://developers.openai.com/api/docs/guides/reasoning), [prompting guide](https://developers.openai.com/cookbook/examples/gpt-5/gpt-5_prompting_guide); Anthropic [pricing](https://platform.claude.com/docs/en/about-claude/pricing), [models](https://platform.claude.com/docs/en/about-claude/models/overview), [Sonnet 5](https://platform.claude.com/docs/en/models/sonnet-5/overview), [Haiku 4.5](https://platform.claude.com/docs/en/models/haiku-4-5/overview), [thinking](https://platform.claude.com/docs/en/build-with-claude/thinking), [steering/cost](https://platform.claude.com/docs/en/build-with-claude/thinking-steering-and-cost), [effort](https://platform.claude.com/docs/en/build-with-claude/effort); [Gema 2025](https://arxiv.org/abs/2507.14417) (Anthropic-led).
Independent: every paper linked in the studies table; [Artificial Analysis](https://artificialanalysis.ai/articles/gpt-5-benchmarks-and-analysis); [Giordano 2026](https://arxiv.org/abs/2605.26937); [Frohn 2026](https://arxiv.org/abs/2604.26954).

Caveats: Cao 2025 full text (ACP), Li 2024 (Springer) and Colangelo 2025 (MDPI) were paywalled or blocked, so their per-model numbers come from abstracts only; OLIVER does not state which Claude Sonnet version it used.
