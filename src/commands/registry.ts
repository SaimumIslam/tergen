/**
 * Command registry. Every action in tergen is a command, reachable from Quick
 * Open (`>`) and optionally bound to a key (features.md §11.3).
 */

export interface Command {
  /** Stable id used in keybindings.json, e.g. "layout.toggleTerminal". */
  id: string;
  /** Shown in Quick Open, e.g. "Toggle Terminal". */
  title: string;
  /** Group shown before the title, e.g. "View". */
  category?: string;
  /** Hidden commands are bindable but not listed in Quick Open. */
  hidden?: boolean;
  /** When false the command is skipped: not run, not listed, key not consumed. */
  enabled?: () => boolean;
  run: () => void | Promise<void>;
}

export class CommandRegistry {
  private commands = new Map<string, Command>();
  /** The last command run and when (ms), so the native menu can skip a
   *  shortcut the key dispatcher already handled. */
  lastRun: { id: string; at: number } | null = null;
  private listeners = new Set<() => void>();

  /** Register a command. Returns a function that unregisters it. */
  register(command: Command, replace = false): () => void {
    if (this.commands.has(command.id) && !replace) {
      throw new Error(`command already registered: ${command.id}`);
    }
    this.commands.set(command.id, command);
    this.emit();
    return () => {
      if (this.commands.get(command.id) === command) {
        this.commands.delete(command.id);
        this.emit();
      }
    };
  }

  get(id: string): Command | undefined {
    return this.commands.get(id);
  }

  isRunnable(id: string): boolean {
    const c = this.commands.get(id);
    return !!c && (c.enabled?.() ?? true);
  }

  /** Run a command. Returns false if it does not exist or is disabled. */
  execute(id: string): boolean {
    const c = this.commands.get(id);
    if (!c || !(c.enabled?.() ?? true)) return false;
    this.lastRun = { id, at: Date.now() };
    try {
      const result = c.run();
      if (result instanceof Promise) {
        result.catch((e) => console.error(`command ${id} failed`, e));
      }
    } catch (e) {
      console.error(`command ${id} failed`, e);
    }
    return true;
  }

  /** Commands for Quick Open: visible and enabled, sorted by label. */
  list(): Command[] {
    return [...this.commands.values()]
      .filter((c) => !c.hidden && (c.enabled?.() ?? true))
      .sort((a, b) => label(a).localeCompare(label(b)));
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit() {
    for (const fn of this.listeners) fn();
  }
}

export function label(c: Command): string {
  return c.category ? `${c.category}: ${c.title}` : c.title;
}
