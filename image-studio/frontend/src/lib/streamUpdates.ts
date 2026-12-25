// Publish the first update immediately, then merge each window's latest fields.
// A terminal event flushes pending fields before clearing the run.
export function streamUpdates<T extends object>(publish: (patch: T) => void) {
  let next = 0;
  let pending: T | undefined;
  let timer: ReturnType<typeof setTimeout> | undefined;
  function flush() {
    clearTimeout(timer);
    timer = undefined;
    if (!pending) return;
    const patch = pending;
    pending = undefined;
    next = Date.now() + 250;
    publish(patch);
  }
  function push(patch: T) {
    pending = pending ? { ...pending, ...patch } : patch;
    const delay = next - Date.now();
    if (delay <= 0) flush();
    else timer ??= setTimeout(flush, delay);
  }
  return { push, flush };
}
