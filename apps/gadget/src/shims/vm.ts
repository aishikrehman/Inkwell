export function runInNewContext(_code: string, ctx: { box: { out: unknown; run: () => unknown } }): void {
  ctx.box.out = ctx.box.run();
}
export default { runInNewContext };
