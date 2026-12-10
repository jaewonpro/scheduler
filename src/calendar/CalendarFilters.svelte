<script>
  import Icon from '../ui/Icon.svelte'
  import { itemStates } from '../items/item-model.js'

  let { tags, filters, onChange } = $props()
  const uid = $props.id()
  let openKey = $state(null)
  let trigger

  const states = Object.entries(itemStates).map(([id, state]) => ({ id, name: state.label, icon: state.icon }))
  let menus = $derived([
    {
      key: 'excludedTagIds', label: 'Tags', all: 'All tags',
      options: [
        ...[...tags].sort((a, b) => b.priority - a.priority || a.name.localeCompare(b.name)),
        { id: '', name: 'Untagged' },
      ],
    },
    { key: 'excludedStates', label: 'State', all: 'All states', options: states },
  ])

  function toggleMenu(key, button) {
    openKey = openKey === key ? null : key
    trigger = button
  }

  function closeOutside(event) {
    if (openKey && !trigger.parentElement.contains(event.target)) openKey = null
  }

  function escape(event) {
    if (openKey && event.key === 'Escape') {
      event.preventDefault()
      openKey = null
      trigger.focus()
    }
  }

  function selectOption(key, id, checked) {
    const excluded = filters[key]
    onChange({ ...filters, [key]: checked ? excluded.filter(value => value !== id) : [...excluded, id] })
  }
</script>

<svelte:window onpointerdown={closeOutside} onfocusin={closeOutside} onkeydown={escape} />

<div class="calendar-filters" role="group" aria-label="Calendar filters">
  {#each menus as { key, label, all, options } (key)}
    {@const count = options.filter(option => !filters[key].includes(option.id)).length}
    {@const filtered = count < options.length}
    {@const buttonId = uid + '-' + key}
    <div class="filter">
      <button id={buttonId} type="button" class:filtered
        aria-expanded={openKey === key} aria-controls={buttonId + '-options'}
        onclick={event => toggleMenu(key, event.currentTarget)}>
        {label}
        {#if filtered}<span class="count">{count}/{options.length}</span>{/if}
        <Icon name="chevron" size={13} />
      </button>
      <div id={buttonId + '-options'} class="options" role="group" aria-labelledby={buttonId} hidden={openKey !== key}>
        <label class="select-all">
          <input type="checkbox" checked={!filtered} indeterminate={filtered && count > 0}
            onchange={event => onChange({ ...filters, [key]: event.currentTarget.checked ? [] : options.map(option => option.id) })} />
          {all}
        </label>
        {#each options as option (option.id)}
          <label>
            <input type="checkbox" checked={!filters[key].includes(option.id)}
              onchange={event => selectOption(key, option.id, event.currentTarget.checked)} />
            {#if option.color}<span class="swatch" style:background-color={option.color} aria-hidden="true"></span>{/if}
            {#if option.icon}<span aria-hidden="true">{option.icon}</span>{/if}
            <span>{option.name}</span>
          </label>
        {/each}
      </div>
    </div>
  {/each}
</div>

<style>
  .calendar-filters { position: relative; display: inline-flex; flex: none; align-items: center; gap: 5px; width: max-content; }
  .calendar-filters::before {
    content: '';
    block-size: 22px;
    margin-inline-end: 6px;
    border-inline-start: 1px solid var(--control-border);
  }
  .filter { position: relative; }
  button {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 5px;
    min-height: 30px;
    padding: 4px 8px;
    border: 1px solid var(--control-border);
    border-radius: 4px;
    background: var(--surface);
    color: var(--text);
    font: inherit;
    font-size: 12px;
    font-weight: 550;
    cursor: pointer;
  }
  button:hover, button[aria-expanded="true"] { background: var(--surface-hover); }
  button.filtered { color: var(--accent-text); background: var(--accent-soft); border-color: var(--accent); }
  .count { font-variant-numeric: tabular-nums; }
  .options {
    position: absolute;
    z-index: 20;
    inset-inline-end: 0;
    top: calc(100% + 4px);
    box-sizing: border-box;
    width: max-content;
    min-width: 9rem;
    max-width: min(16rem, calc(100vw - 3rem));
    max-height: min(18rem, 50dvh);
    overflow-y: auto;
    overscroll-behavior: contain;
    padding: 4px;
    border: 1px solid var(--control-border);
    border-radius: 6px;
    color: var(--text);
    background: var(--surface);
    box-shadow: var(--popup-shadow);
  }
  label { display: flex; align-items: center; gap: 6px; padding: 6px; font-size: 13px; line-height: 1.35; overflow-wrap: anywhere; cursor: pointer; }
  label:hover, label:focus-within { background: var(--surface-hover); }
  :global(.workspace.light) :is(button:hover, button[aria-expanded="true"], label:hover, label:focus-within) { color: var(--light-accent); }
  .select-all { margin-bottom: 2px; border-block-end: 1px solid var(--line); font-weight: 600; }
  input { flex: none; margin: 0; accent-color: var(--accent); }
  .swatch { flex: none; width: 9px; height: 9px; border-radius: 2px; box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--text) 20%, transparent); }
  @media (max-width: 480px) { .filter { position: static; } }
</style>
