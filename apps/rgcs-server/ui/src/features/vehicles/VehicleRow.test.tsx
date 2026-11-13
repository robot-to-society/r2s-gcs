// The vehicle list row (UX review 2026-10-26): state readable without colour.
import { fireEvent, render, screen, within } from '@testing-library/react'
import { describe, expect, it, vi } from 'vitest'
import type { VehicleState } from '../../shared/api/types'
import { t } from '../../shared/i18n'
import { VehicleRow } from './VehicleRow'

const v: VehicleState = {
  sysid: 4, name: 'UAV-04', kind: 'rover', mode: 'AUTO', armed: true, lat: 0, lon: 0, alt_rel: 0, alt_msl: 0, hdg: 90,
  ground_speed: 1.2, climb: 0, battery: { pct: 80, volt: 12, current: null }, link: 'ok', last_rx_ms: 0,
  gps: { fix: 3, sats: 10, hdop: 1 }, warn: false, unread: 0,
}
const row = (over: Partial<VehicleState> = {}) => {
  render(<VehicleRow vehicle={{ ...v, ...over }} selected={false} dict={t('ja')} onSelect={() => {}} />)
  return screen.getByRole('option')
}

describe('VehicleRow', () => {
  it('an_armed_vehicle_shows_a_power_mark_and_a_filled_badge', () => {
    const r = row()
    expect(within(r).getByRole('img', { name: 'アーム中' })).toBeInTheDocument()
    expect(within(r).getByText('AUTO').className).toContain('armed')
  })

  it('a_disarmed_vehicle_has_no_power_mark', () => {
    const r = row({ armed: false, mode: 'HOLD' })
    expect(within(r).queryByRole('img', { name: 'アーム中' })).not.toBeInTheDocument()
    expect(within(r).getByText('HOLD').className).not.toContain('armed')
    expect(within(r).getByText('HOLD').getAttribute('title')).toBe('HOLD · ディスアーム')
  })

  it('an_unknown_battery_is_an_empty_dashed_bar_with_a_dash', () => {
    const r = row({ kind: 'copter', battery: { pct: null, volt: 0, current: null } })
    const bar = r.querySelector('.batt')!
    expect(bar.className).toContain('unknown')
    expect(bar.getAttribute('title')).toBe('バッテリー残量不明')
    expect((bar.firstElementChild as HTMLElement).style.width).toBe('0%')
    expect(within(r).getByText('—')).toBeInTheDocument()
  })

  it('the lead heading arrow turns with the heading; none without one', () => {
    const r = row({ hdg: 90 })
    const nav = within(r).getByRole('img', { name: '方位 90°' })
    expect((nav.firstElementChild as SVGElement).style.transform).toBe('rotate(90deg)')
  })

  it('no heading arrow when the heading is unknown', () => {
    const r = row({ hdg: null })
    expect(within(r).queryByRole('img', { name: /方位/ })).not.toBeInTheDocument()
  })

  it('a rover lists its distance from home instead of altitude', () => {
    const r = row({ lat: 36.001, lon: 139, home: { lat: 36, lon: 139, alt: 0 } })
    expect(within(r).getByTitle('ホームから')).toHaveTextContent('111 m')
  })

  it('ctrl_click_and_meta_click_toggle_instead_of_select', () => {
    const onSelect = vi.fn()
    const onToggle = vi.fn()
    render(<VehicleRow vehicle={v} selected={false} dict={t('ja')} onSelect={onSelect} onToggle={onToggle} />)
    const r = screen.getByRole('option')
    fireEvent.click(r, { ctrlKey: true })
    fireEvent.click(r, { metaKey: true })
    expect(onToggle).toHaveBeenCalledTimes(2)
    expect(onToggle).toHaveBeenCalledWith(4)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('mac_ctrl_click_arrives_as_contextmenu_and_toggles_without_a_menu', () => {
    const onSelect = vi.fn()
    const onToggle = vi.fn()
    render(<VehicleRow vehicle={v} selected={false} dict={t('ja')} onSelect={onSelect} onToggle={onToggle} />)
    const r = screen.getByRole('option')
    const shown = fireEvent.contextMenu(r, { ctrlKey: true, button: 0 })
    expect(shown).toBe(false)
    expect(onToggle).toHaveBeenCalledTimes(1)
    expect(onToggle).toHaveBeenCalledWith(4)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('a_click_after_the_ctrl_contextmenu_does_not_toggle_back', () => {
    const onToggle = vi.fn()
    render(<VehicleRow vehicle={v} selected={false} dict={t('ja')} onSelect={() => {}} onToggle={onToggle} />)
    const r = screen.getByRole('option')
    fireEvent.contextMenu(r, { ctrlKey: true, button: 0 })
    fireEvent.click(r, { ctrlKey: true })
    expect(onToggle).toHaveBeenCalledTimes(1)
  })

  it('a_plain_right_click_keeps_the_default_menu', () => {
    const onToggle = vi.fn()
    render(<VehicleRow vehicle={v} selected={false} dict={t('ja')} onSelect={() => {}} onToggle={onToggle} />)
    const shown = fireEvent.contextMenu(screen.getByRole('option'), { button: 2 })
    expect(shown).toBe(true)
    expect(onToggle).not.toHaveBeenCalled()
  })

  it('a_lost_vehicle_offers_removal_from_the_list_without_selecting_it', () => {
    const onSelect = vi.fn()
    const onForget = vi.fn()
    const d = t('ja')
    render(<VehicleRow vehicle={{ ...v, link: 'lost' }} selected={false} dict={d} onSelect={onSelect} onForget={onForget} />)
    fireEvent.click(screen.getByRole('button', { name: d.forgetVehicle }))
    expect(onForget).toHaveBeenCalledWith(4)
    expect(onSelect).not.toHaveBeenCalled()
  })

  it('a_connected_vehicle_has_no_removal_button', () => {
    const d = t('ja')
    render(<VehicleRow vehicle={{ ...v, link: 'delay' }} selected={false} dict={d} onSelect={() => {}} onForget={() => {}} />)
    expect(screen.queryByRole('button', { name: d.forgetVehicle })).toBeNull()
  })

  it('a_plain_click_still_selects', () => {
    const onSelect = vi.fn()
    const onToggle = vi.fn()
    render(<VehicleRow vehicle={v} selected={false} dict={t('ja')} onSelect={onSelect} onToggle={onToggle} />)
    fireEvent.click(screen.getByRole('option'))
    expect(onSelect).toHaveBeenCalledWith(4)
    expect(onToggle).not.toHaveBeenCalled()
  })

  it('a_problem_vehicle_gets_the_problem_class_and_a_chip', () => {
    const d = t('ja')
    render(<VehicleRow vehicle={v} selected={false} dict={d} onSelect={() => {}} problems={['gps']} />)
    const r = screen.getByRole('option')
    expect(r.className).toContain('problem')
    expect(within(r).getByText(d.fpProbGps)).toBeInTheDocument()
  })
})
