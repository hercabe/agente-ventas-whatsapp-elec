// Storage de supabase-js persistido en un archivo local con permisos 600.
// Guarda access + refresh token del usuario; supabase-js lo refresca y reescribe solo.
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";
import type { SupportedStorage } from "@supabase/supabase-js";

export class FileSessionStore implements SupportedStorage {
  constructor(private readonly file: string) {}

  private read(): Record<string, string> {
    if (!existsSync(this.file)) return {};
    try {
      return JSON.parse(readFileSync(this.file, "utf8")) as Record<string, string>;
    } catch {
      return {};
    }
  }

  private write(data: Record<string, string>) {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 });
    writeFileSync(this.file, JSON.stringify(data), { mode: 0o600 });
    chmodSync(this.file, 0o600);
  }

  getItem(key: string): string | null {
    return this.read()[key] ?? null;
  }

  setItem(key: string, value: string): void {
    const data = this.read();
    data[key] = value;
    this.write(data);
  }

  removeItem(key: string): void {
    const data = this.read();
    delete data[key];
    this.write(data);
  }

  clear(): void {
    if (existsSync(this.file)) rmSync(this.file);
  }
}
