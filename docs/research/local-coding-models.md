# Local coding models for a 24 GB Mac

Research date: December 24, 2026. Target: Apple M5 Pro, 20 GPU cores, 24 GB unified memory. These are published results, not measurements on the target laptop.

Start with [Qwen3.5 9B, MLX 4-bit](https://huggingface.co/mlx-community/Qwen3.5-9B-MLX-4bit) for repository questions, comparing solutions and small edits. It leaves room for a browser, editor and build tools. If speed matters more than memory, try [GPT-OSS 20B](https://huggingface.co/mlx-community/gpt-oss-20b-MXFP4-Q8) next. For short summaries and routing, Qwen3.5 4B needs less memory than either.

## Measured speed and memory

Each model links to a single public oMLX run with the same chip, GPU core count, memory and 4,096 input tokens. First token measures the initial wait. Output is generation speed after that wait. Peak is the benchmark's memory metric, not total system RAM use. Software versions, prompts, tokenizers and acceleration differ. Treat these as examples of achievable configurations, not controlled head-to-head averages.

| Model and configuration | Input tok/s | First token | Output tok/s | Peak GB | LiveCodeBench v6 |
|---|---:|---:|---:|---:|---:|
| [Qwen3.5 4B, MTPLX 4-bit](https://omlx.ai/benchmarks/performance/o73qmgq5) | 2,292 | 1.79 s | 86.1 | 4.1 | 55.8 |
| [Qwen3-Coder 30B A3B Instruct, 4-bit](https://omlx.ai/benchmarks/performance/tlthy0ab) | 2,392 | 1.71 s | 78.5 | 16.3 | N/A |
| [GPT-OSS 20B, MXFP4-Q8](https://omlx.ai/benchmarks/performance/6cnnelhy) | 2,340 | 1.75 s | 78.1 | 11.8 | 74.6 |
| [Gemma 4 26B A4B IT, 4-bit](https://omlx.ai/benchmarks/performance/u76xskle) | 1,947 | 2.10 s | 65.3 | 14.7 | 77.1 |
| [Qwen3.5 9B, 4-bit](https://omlx.ai/benchmarks/performance/em5vshwm) | 1,431 | 2.86 s | 58.9 | 6.4 | 65.6 |
| [Qwen3.8 27B, oQ3e with MTP](https://omlx.ai/benchmarks/performance/aq6ylqv0) | 491 | 8.34 s | 34.1 | 16.2 | 90.3 |
| [Qwen4 35B A3B, oQ4e with MTP and offload](https://omlx.ai/benchmarks/performance/46d908lr) | 627 | 6.53 s | 16.8 | 9.7 | N/A |

For speed alone, [Gemma 4 E2B IT 4-bit](https://omlx.ai/benchmarks/performance/gvtl30hh) reached 122.1 output tokens/s at 3.0 GB on a different M5 Pro with 16 GPU cores and 24 GB. Its LiveCodeBench score was 44.0. Try it for labeling rather than independent edits.

## What matters for an agent

- **Tool calls:** [Qwen's evaluation](https://huggingface.co/Qwen/Qwen3.5-9B) reports BFCL-V4 function-calling scores of 66.1 for 9B and 50.3 for 4B. That is why 9B is the default despite the speed gap. Qwen enables thinking by default. Try turning it off for routine summaries. [OpenAI requires Harmony formatting](https://huggingface.co/openai/gpt-oss-20b) for GPT-OSS. Verify a real tool round trip before relying on it.
- **Coding:** LiveCodeBench measures coding problems, not success editing this repository. Scores come from [Qwen3.5, including GPT-OSS](https://huggingface.co/Qwen/Qwen3.5-9B), [Google](https://huggingface.co/google/gemma-4-12B-it) and [Qwen3.8](https://huggingface.co/Qwen/Qwen3.8-27B). N/A means no score used. These evaluations used different setups, not the Mac configurations above. Qwen3.8 also reports 61.7 on SWE-bench Pro. Do not assume the 3-bit build keeps that score.
- **Long prompts:** The GPT-OSS run above slowed to 66.1 output tokens/s at 16K and used 12.1 GB. A [16-core, 24 GB Qwen 9B run](https://omlx.ai/benchmarks/performance/wveazayz) reached 52.3 at 16K and used 6.7 GB. Select relevant files rather than sending the whole repository. Qwen4's low memory figure reflects SSD and expert offload, not a fully resident model.

## First experiment

Keep Pi as the agent. [Pi supports local servers](https://github.com/earendil-works/pi/blob/main/packages/coding-agent/docs/models.md#connect-local-models), and [oMLX](https://github.com/jundot/omlx) serves an OpenAI-compatible API on the Mac. Start with one model at a time, 16K context and only the tools the task needs. Keep inference on localhost and make any paid fallback explicit. External tools can still send data off the Mac.

Compare 9B and GPT-OSS on the same three tasks with normal apps open: trace a feature to its source, compare two approaches against the code, then fix a known small bug in a disposable checkout and run its focused check. Record correct answers, invalid tool calls, time to a verified result, memory pressure and change in swap. Count tasks finished without cloud help, not just tokens per second. No paid-token savings or parity with Codex have been measured.
