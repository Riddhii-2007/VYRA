export interface WriteQueue {
  enqueue<T>(task: () => Promise<T>): Promise<T>;
  whenIdle(): Promise<void>;
}

/**
 * Serializes async storage/chain tasks strictly FIFO so two writes can never
 * interleave, assign duplicate permanent IDs, or race against lock/reset.
 */
export function createWriteQueue(): WriteQueue {
  let tail: Promise<void> = Promise.resolve();

  return {
    enqueue<T>(task: () => Promise<T>): Promise<T> {
      const result = tail.then(task);
      // Keep the queue alive even if an individual task rejects
      tail = result.then(
        () => undefined,
        () => undefined
      );
      return result;
    },
    whenIdle(): Promise<void> {
      return tail;
    },
  };
}
