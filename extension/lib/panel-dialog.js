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
