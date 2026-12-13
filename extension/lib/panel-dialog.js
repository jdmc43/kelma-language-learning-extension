export function confirmAction({ title, detail, action, danger = false }) {
  const dialog = document.getElementById('confirm-dialog')
  if (dialog.open) return Promise.resolve(false)
  document.getElementById('confirm-title').textContent = title
  document.getElementById('confirm-detail').textContent = detail
  const button = document.getElementById('confirm-action')
  button.textContent = action
  button.className = danger ? 'button primary destructive' : 'button primary'
  dialog.returnValue = ''
  return new Promise(resolve => {
    dialog.addEventListener('close', () => resolve(dialog.returnValue === 'confirm'), { once: true })
    dialog.showModal()
  })
}

/**
 * A question with several answers (kelma.tech's three-way alerts): resolves the
 * chosen value, or null when dismissed. choices: [{ value, label, primary?, danger? }].
 */
export function chooseAction({ title, detail, choices }) {
  // (The same look as confirmAction's alert.)
  const dialog = document.createElement('dialog')
  dialog.className = 'alert'
  const heading = document.createElement('h2')
  heading.textContent = title
  const text = document.createElement('p')
  text.textContent = detail
  const actions = document.createElement('form')
  actions.method = 'dialog'
  actions.className = 'actions end'
  for (const choice of choices) {
    const button = document.createElement('button')
    button.value = choice.value
    button.type = 'submit'
    button.className = `button ${choice.primary ? 'primary' : choice.danger ? 'quiet danger' : 'secondary'}`
    button.textContent = choice.label
    actions.append(button)
  }
  dialog.append(heading, text, actions)
  document.body.append(dialog)
  return new Promise(resolve => {
    dialog.addEventListener('close', () => {
      const value = choices.some(choice => choice.value === dialog.returnValue) ? dialog.returnValue : null
      dialog.remove()
      resolve(value)
    }, { once: true })
    dialog.showModal()
  })
}
