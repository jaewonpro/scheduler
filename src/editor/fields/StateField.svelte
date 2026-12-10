<script>
  import { itemStates } from '../../items/item-model.js'

  let { state = $bindable('todo'), stateName = $bindable(''), disabled = false } = $props()
  const id = $props.id()
  const order = Object.keys(itemStates)
  let nextState = $derived(order[(order.indexOf(state) + 1) % order.length])
  let cycleLabel = $derived(`Page state is ${itemStates[state].label}. Switch to ${itemStates[nextState].label}.`)

  function cycleState() {
    state = nextState
    stateName = ''
  }
</script>

<div class="field">
  <span {id} class="label">Page state</span>
  <div class="control" role="group" aria-labelledby={id} class:disabled>
    <button type="button" {disabled} aria-label={cycleLabel} title={cycleLabel}
      onclick={cycleState}><span aria-hidden="true">{itemStates[state].icon}</span></button>
    <input aria-label="Page state name" placeholder={itemStates[state].label} {disabled} bind:value={stateName} />
  </div>
</div>

<style>
  .field { display: flex; align-items: center; gap: 8px; min-width: 0; max-width: 100%; }
  .label { flex: none; font-size: 13px; font-weight: 600; }
  .control {
    display: flex; align-items: stretch; box-sizing: border-box; min-width: 0; height: 30px;
    border: 1px solid var(--control-border); border-radius: 5px; background: var(--surface);
  }
  .control:focus-within { border-color: var(--focus-ring); outline: 2px solid var(--accent-soft); }
  .control.disabled { opacity: .65; }
  button, input { box-sizing: border-box; border: 0; background: transparent; color: inherit; font: inherit; }
  button { display: grid; place-items: center; width: 34px; padding: 0; border-radius: 4px; font-size: 16px; }
  button:enabled { cursor: pointer; }
  button:enabled:hover { background: var(--surface-hover); }
  :global(.workspace.light) button:enabled:hover { box-shadow: inset 0 -2px var(--light-accent); }
  input { flex: 1; min-width: 0; padding: 0 6px; border-radius: 4px; font-size: 13px; }
  button:focus-visible, input:focus-visible { outline: 2px solid var(--focus-ring); outline-offset: -2px; }
  input::placeholder { color: var(--text-muted); opacity: 1; }
  @media (forced-colors: active) {
    .control:focus-within, button:focus-visible, input:focus-visible { outline-color: Highlight; }
  }
</style>
