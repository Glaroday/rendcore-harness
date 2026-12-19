/** Keep the mirror entry in the sidebar action row, including after React remounts it. */
export function placeUpdateMirrorButton(settingsArea: HTMLElement, button: HTMLButtonElement): void {
  const actions =
    settingsArea.querySelector<HTMLElement>('[data-dsh-sidebar-settings-actions]')
    ?? settingsArea.querySelector<HTMLElement>('[data-dsh-desktop-utility-actions]')
    ?? settingsArea.querySelector<HTMLElement>('[data-dsh-desktop-utilities]')
    ?? settingsArea.querySelector<HTMLElement>('[data-slot="settings.launcher.action"]')
    ?? settingsArea.querySelector<HTMLElement>('[class*="triggerRow"]')
    ?? settingsArea
  if (button.parentElement !== actions) actions.appendChild(button)
}
