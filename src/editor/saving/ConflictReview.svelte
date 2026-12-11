<script>
  import { onMount } from 'svelte'
  import { connection } from '../../items/connection.js'

  let { review, onResolve, onCancel } = $props()
  const headingId = $props.id()
  let dialog
  let choices = $state({})
  const ready = $derived(review.conflicts.every(conflict => choices[conflict.key]))

  onMount(() => {
    dialog.showModal()
    return () => dialog?.close()
  })
</script>

<dialog bind:this={dialog} aria-labelledby={headingId} oncancel={event => { event.preventDefault(); onCancel() }}>
  <header><h2 id={headingId}>Review changes</h2></header>
  <div class="body">
    {#if review.conflicts.length}
      <p>Choose which edits to save.</p>
      {#each review.conflicts as conflict (conflict.key)}
        <fieldset disabled={$connection.offline}>
          <legend>{conflict.label}</legend>
          {#each ['mine', 'latest'] as side}
            {@const value = side === 'mine' ? conflict.mine : conflict.theirs}
            <div class="option">
              <label>
                <input type="radio" name={conflict.key} checked={choices[conflict.key] === side}
                  onchange={() => { choices[conflict.key] = side }} />
                {side === 'mine' ? 'My draft' : 'Latest saved'}
              </label>
              {#if value.length > 220}
                <details><summary>View full text</summary><pre>{value}</pre></details>
              {:else}
                <pre>{value}</pre>
              {/if}
            </div>
          {/each}
        </fieldset>
      {/each}
    {:else}
      <p>Your edits and the latest saved changes can be combined.</p>
    {/if}
  </div>
  <footer>
    <button type="button" onclick={onCancel}>Keep editing</button>
    <button type="button" class="primary" disabled={!ready || $connection.offline} onclick={() => onResolve(review.resolve(choices))}>Apply changes</button>
  </footer>
</dialog>

<style>
  dialog { width: min(32rem, calc(100% - 2rem)); max-height: calc(100dvh - 2rem); box-sizing: border-box; margin: auto; padding: 0; border: 1px solid var(--border-grid); border-radius: 12px; background: var(--bg-surface); color: var(--text-primary); box-shadow: var(--shadow-popup); }
  dialog[open] { display: flex; flex-direction: column; }
  dialog::backdrop { background: var(--bg-backdrop); }
  header, footer { flex: none; padding: .55rem .85rem; }
  header { border-bottom: 1px solid var(--border-grid); }
  h2 { margin: 0; font-size: 1.1rem; }
  .body { overflow-y: auto; min-height: 0; padding: .75rem .85rem; }
  p { margin: 0; font-size: .9rem; }
  fieldset { min-width: 0; margin: .75rem 0 0; padding: .5rem .65rem; border: 1px solid var(--border-grid); border-radius: 6px; }
  legend, label { font-size: .85rem; font-weight: 600; }
  label { display: flex; align-items: center; gap: .4rem; cursor: pointer; }
  input { margin: 0; }
  .option + .option { margin-top: .6rem; }
  pre, details { margin: .25rem 0 0 1.25rem; font: inherit; font-size: .82rem; }
  pre { white-space: pre-wrap; overflow-wrap: anywhere; }
  details pre { max-height: 10rem; margin-left: 0; overflow: auto; }
  summary { cursor: pointer; color: var(--text-link); }
  footer { display: flex; justify-content: flex-end; gap: .5rem; border-top: 1px solid var(--border-grid); }
  button { padding: .4rem .8rem; border: 1px solid var(--border-control); border-radius: 5px; background: var(--bg-surface); color: inherit; font: inherit; font-size: .85rem; cursor: pointer; }
  .primary { background: var(--bg-brand); color: var(--text-on-brand); border-color: var(--bg-brand); }
  button:disabled { opacity: .55; cursor: default; }
</style>
