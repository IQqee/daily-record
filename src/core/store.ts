import { type AppData, cloneData } from "./model";
import { type RecordRepository } from "./storage";

export type DataListener = (data: AppData) => void;

export class RecordStore {
  private data: AppData;
  private queue: Promise<void> = Promise.resolve();
  private readonly listeners = new Set<DataListener>();

  constructor(
    private readonly repository: RecordRepository,
    initialData: AppData,
  ) {
    this.data = cloneData(initialData);
  }

  static async open(repository: RecordRepository): Promise<RecordStore> {
    return new RecordStore(repository, await repository.loadData());
  }

  snapshot(): AppData {
    return cloneData(this.data);
  }

  subscribe(listener: DataListener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  mutate(operation: (current: AppData) => AppData): Promise<void> {
    const nextOperation = this.queue
      .catch(() => undefined)
      .then(async () => {
        const next = operation(cloneData(this.data));
        await this.repository.replaceAll(next);
        this.data = cloneData(next);
        for (const listener of this.listeners) listener(this.snapshot());
      });
    this.queue = nextOperation;
    return nextOperation;
  }

  replaceAll(data: AppData): Promise<void> {
    const replacement = cloneData(data);
    return this.mutate(() => replacement);
  }
}
