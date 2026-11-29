import { createMemo, createSignal, For, Show } from "solid-js";
import { revealLine, type Tab } from "../editor/tabs";
import { type CsvTable, isNumeric, sortRows } from "./csv";

/** Rows rendered at once; the rest wait behind "Show more". */
const PAGE = 2000;

export function CsvView(props: { tab: Tab; table: CsvTable }) {
  const [sort, setSort] = createSignal<{ col: number; dir: 1 | -1 } | null>(null);
  const [limit, setLimit] = createSignal(PAGE);
  const [filter, setFilter] = createSignal("");

  const cols = () => Array.from({ length: props.table.columns }, (_, i) => i);
  /** Columns where every non-blank cell is a number. */
  const numericCols = createMemo(() => {
    const t = props.table;
    const sample = t.rows.slice(0, 500);
    return cols().map((c) => {
      const cells = sample.map((r) => r[c] ?? "").filter((s) => s.trim());
      return cells.length > 0 && cells.every(isNumeric);
    });
  });

  const order = createMemo(() => {
    const t = props.table;
    const s = sort();
    let idx = s ? sortRows(t.rows, s.col, s.dir) : t.rows.map((_, i) => i);
    const q = filter().trim().toLowerCase();
    if (q) idx = idx.filter((i) => t.rows[i]?.some((cell) => cell.toLowerCase().includes(q)));
    return idx;
  });
  const shown = () => order().slice(0, limit());

  const toggleSort = (col: number) =>
    setSort((s) => (s?.col !== col ? { col, dir: 1 } : s.dir === 1 ? { col, dir: -1 } : null));

  return (
    <div class="viewer-col">
      <div class="viewer-tools">
        <input
          class="csv-filter"
          type="search"
          placeholder="Filter rows"
          aria-label="Filter rows"
          value={filter()}
          onInput={(e) => {
            setFilter(e.currentTarget.value);
            setLimit(PAGE);
          }}
        />
        <Show when={filter().trim()}>
          <span class="muted">
            {order().length} of {props.table.rows.length}
          </span>
        </Show>
        <span class="viewer-tools-gap" />
        <span class="muted">Click a header to sort · a row number to go to its line</span>
      </div>
      <div class="viewer-scroll csv">
        <Show when={props.table.unterminated}>
          <div class="viewer-hint warn">
            A quoted field is never closed; the last row runs to the end of the file.
          </div>
        </Show>
        <Show
          when={props.table.header.length}
          fallback={<p class="muted viewer-pad">Empty file.</p>}
        >
          <table class="csv-table">
            <thead>
              <tr>
                <th class="csv-num">#</th>
                <For each={cols()}>
                  {(c) => (
                    <th
                      classList={{ "is-number": numericCols()[c] }}
                      aria-sort={
                        sort()?.col === c
                          ? sort()?.dir === 1
                            ? "ascending"
                            : "descending"
                          : undefined
                      }
                    >
                      <button type="button" onClick={() => toggleSort(c)}>
                        {props.table.header[c] || <span class="muted">column {c + 1}</span>}
                        <span class="csv-sort">
                          {sort()?.col === c ? (sort()?.dir === 1 ? "▲" : "▼") : ""}
                        </span>
                      </button>
                    </th>
                  )}
                </For>
              </tr>
            </thead>
            <tbody>
              <For each={shown()}>
                {(i) => {
                  const row = () => props.table.rows[i] ?? [];
                  const line = () => props.table.lines[i] ?? 1;
                  return (
                    <tr classList={{ "is-ragged": row().length !== props.table.header.length }}>
                      <td class="csv-num">
                        <button
                          type="button"
                          title={`Line ${line()}`}
                          onClick={() => revealLine(props.tab.id, line())}
                        >
                          {i + 1}
                        </button>
                      </td>
                      <For each={cols()}>
                        {(c) => (
                          <td
                            classList={{
                              "is-number": numericCols()[c],
                              "is-missing": c >= row().length,
                            }}
                          >
                            {row()[c] ?? ""}
                          </td>
                        )}
                      </For>
                    </tr>
                  );
                }}
              </For>
            </tbody>
          </table>
          <Show when={order().length > limit()}>
            <div class="viewer-pad">
              <button type="button" class="btn small" onClick={() => setLimit((n) => n + PAGE)}>
                Show more ({order().length - limit()} left)
              </button>
            </div>
          </Show>
        </Show>
      </div>
    </div>
  );
}
