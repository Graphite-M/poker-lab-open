/** Fixed valid sample stream used only for non-scored adapter smoke checks. */
export function createRng(seed: number): () => number {
  void seed;
  return () => 0.5;
}
