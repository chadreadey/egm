// @egm/pipeline — retrieve → screen → classify → synthesize.
// See docs/01-architecture/agent-pipeline.md and docs/01-architecture/retrieval-layer.md.
export const PIPELINE_PACKAGE = "@egm/pipeline";
export * from "./llm";
export * from "./retrieval";
export * from "./synonyms";
export * from "./stages";
export * from "./orchestrator";
