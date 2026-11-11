import { expect, it } from 'vitest'
import { DEFAULT_SETTINGS } from './settings'

it('keeps buildings disabled until server settings have loaded', () => {
  expect(DEFAULT_SETTINGS.buildings_tileset).toBeNull()
})
