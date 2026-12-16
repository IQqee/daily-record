import {
  DATA_SCHEMA_VERSION,
  type AppData,
  type DailyEntry,
  type Section,
  cloneData,
  emptyData,
} from "./model";
import { canonicalColor } from "./colors";

export interface RecordRepository {
  loadData(): Promise<AppData>;
  replaceAll(data: AppData): Promise<void>;
  close(): void;
}

const DB_VERSION = 1;
const SECTION_STORE = "sections";
const ENTRY_STORE = "entries";
const META_STORE = "meta";

const requestResult = <T>(request: IDBRequest<T>): Promise<T> =>
  new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result);
    request.onerror = () =>
      reject(request.error ?? new Error("IndexedDB 请求失败"));
  });

const transactionComplete = (transaction: IDBTransaction): Promise<void> =>
  new Promise((resolve, reject) => {
    transaction.oncomplete = () => resolve();
    transaction.onerror = () =>
      reject(transaction.error ?? new Error("本机数据写入失败"));
    transaction.onabort = () =>
      reject(transaction.error ?? new Error("本机数据写入已取消"));
  });

export class IndexedDbRepository implements RecordRepository {
  private readonly database: Promise<IDBDatabase>;

  constructor(
    private readonly factory: IDBFactory = indexedDB,
    private readonly databaseName = "daily-record",
  ) {
    this.database = this.open();
  }

  private open(): Promise<IDBDatabase> {
    return new Promise((resolve, reject) => {
      const request = this.factory.open(this.databaseName, DB_VERSION);
      request.onupgradeneeded = () => {
        const database = request.result;
        if (!database.objectStoreNames.contains(SECTION_STORE)) {
          database.createObjectStore(SECTION_STORE, { keyPath: "id" });
        }
        if (!database.objectStoreNames.contains(ENTRY_STORE)) {
          database.createObjectStore(ENTRY_STORE, { keyPath: "key" });
        }
        if (!database.objectStoreNames.contains(META_STORE)) {
          database.createObjectStore(META_STORE);
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () =>
        reject(request.error ?? new Error("无法打开本机数据库"));
      request.onblocked = () => reject(new Error("本机数据库正被其他页面占用"));
    });
  }

  async loadData(): Promise<AppData> {
    const database = await this.database;
    const transaction = database.transaction(
      [SECTION_STORE, ENTRY_STORE, META_STORE],
      "readonly",
    );
    const completed = transactionComplete(transaction);
    const sectionsRequest = transaction
      .objectStore(SECTION_STORE)
      .getAll() as IDBRequest<Section[]>;
    const entriesRequest = transaction
      .objectStore(ENTRY_STORE)
      .getAll() as IDBRequest<DailyEntry[]>;
    const schemaRequest = transaction
      .objectStore(META_STORE)
      .get("schemaVersion") as IDBRequest<unknown>;
    const orderRequest = transaction
      .objectStore(META_STORE)
      .get("sectionOrder") as IDBRequest<unknown>;
    const [sections, entries, schemaVersion, savedOrder] = await Promise.all([
      requestResult(sectionsRequest),
      requestResult(entriesRequest),
      requestResult(schemaRequest),
      requestResult(orderRequest),
    ]);
    await completed;

    if (schemaVersion === undefined && sections.length === 0 && entries.length === 0) {
      return emptyData();
    }
    if (schemaVersion !== DATA_SCHEMA_VERSION) {
      throw new Error("本机数据版本不受支持");
    }
    const normalizedSections = sections.map((section) =>
      section.mode === "subcategories"
        ? {
            ...section,
            color: canonicalColor(section.color),
            subcategories: section.subcategories.map((subcategory) => ({
              ...subcategory,
              color: canonicalColor(subcategory.color),
            })),
          }
        : { ...section, color: canonicalColor(section.color) },
    );
    const order = Array.isArray(savedOrder)
      ? new Map(
          savedOrder
            .filter((id): id is string => typeof id === "string")
            .map((id, index) => [id, index]),
        )
      : new Map<string, number>();
    return {
      schemaVersion: DATA_SCHEMA_VERSION,
      sections: normalizedSections.sort(
        (left, right) =>
          (order.get(left.id) ?? Number.MAX_SAFE_INTEGER) -
            (order.get(right.id) ?? Number.MAX_SAFE_INTEGER) ||
          Date.parse(left.createdAt) - Date.parse(right.createdAt) ||
          left.id.localeCompare(right.id),
      ),
      entries,
    };
  }

  async replaceAll(source: AppData): Promise<void> {
    const database = await this.database;
    const data = cloneData(source);
    const transaction = database.transaction(
      [SECTION_STORE, ENTRY_STORE, META_STORE],
      "readwrite",
    );
    const completed = transactionComplete(transaction);

    try {
      transaction.objectStore(SECTION_STORE).clear();
      transaction.objectStore(ENTRY_STORE).clear();
      transaction.objectStore(META_STORE).clear();
      for (const section of data.sections) {
        transaction.objectStore(SECTION_STORE).put(section);
      }
      for (const entry of data.entries) {
        transaction.objectStore(ENTRY_STORE).put(entry);
      }
      transaction
        .objectStore(META_STORE)
        .put(DATA_SCHEMA_VERSION, "schemaVersion");
      transaction
        .objectStore(META_STORE)
        .put(data.sections.map((section) => section.id), "sectionOrder");
    } catch (error) {
      try {
        transaction.abort();
      } catch {
        // The transaction may already have aborted after a failed request.
      }
      await completed.catch(() => undefined);
      throw error;
    }

    await completed;
  }

  close(): void {
    void this.database.then((database) => database.close()).catch(() => undefined);
  }
}
