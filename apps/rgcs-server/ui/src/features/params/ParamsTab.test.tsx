import { fireEvent, render, screen } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { t } from '../../shared/i18n'
import { setMonitorMode } from '../../shared/api/monitorMode'
import { EMPTY_CHANGES } from './changes'
import { ChangeSet } from './ChangeSet'
import { ParamsTab } from './ParamsTab'
import type { ParamRow } from './search'

const bitmask: ParamRow = { name: 'LOG_BITMASK', value: 5, index: 1, ptype: 6, meta: { n: 'Log bitmask', d: '', b: { '0': 'Fast Attitude', '1': 'Medium Attitude', '2': 'GPS' } } }
const plain: ParamRow = { name: 'FENCE_ALT_MAX', value: 100, index: 2, ptype: 9, meta: { n: 'Fence', d: '' } }

describe('ParamsTab bitmask rows', () => {
  it('a_bitmask_parameter_opens_the_bit_editor_and_applies_its_value', () => {
    const onChange = vi.fn()
    render(<ParamsTab rows={[bitmask, plain]} total={2} progress={null} query="" changes={EMPTY_CHANGES} busy={false} dict={t('ja')} onQuery={() => {}} onRefresh={() => {}} onChange={onChange} />)
    expect(screen.getAllByRole('button', { name: 'ビットを選んで設定' })).toHaveLength(1)
    fireEvent.click(screen.getByRole('button', { name: 'ビットを選んで設定' }))
    fireEvent.click(screen.getByRole('checkbox', { name: /Medium Attitude/ }))
    fireEvent.click(screen.getByRole('button', { name: '適用' }))
    expect(onChange).toHaveBeenCalledWith('LOG_BITMASK', 7)
    expect(screen.queryByRole('dialog')).toBeNull()
  })
})

describe('params in monitor mode', () => {
  afterEach(() => setMonitorMode(false))

  it('write_and_refresh_are_disabled_values_still_listed', () => {
    setMonitorMode(true)
    const dict = t('ja')
    const onRefresh = vi.fn()
    const onWrite = vi.fn(async () => {})
    const changes = new Map([['ATC_RAT_RLL_P', 0.2]])
    render(
      <>
        <ParamsTab rows={[plain]} total={1} progress={null} query="" changes={EMPTY_CHANGES} busy={false} dict={dict} onQuery={() => {}} onRefresh={onRefresh} onChange={() => {}} />
        <ChangeSet changes={changes} entries={new Map()} meta={{}} results={null} armed={false} downloading={false} busy={false} error={null} dict={dict} onClear={() => {}} onClearAll={() => {}} onWrite={onWrite} />
      </>,
    )
    expect(screen.getByText('FENCE_ALT_MAX')).toBeInTheDocument()
    const refresh = screen.getByRole('button', { name: dict.paramRefresh })
    const write = screen.getByRole('button', { name: dict.paramWrite })
    for (const b of [refresh, write]) {
      expect(b).toBeDisabled()
      expect(b).toHaveAttribute('title', dict.monitorModeHint)
    }
    fireEvent.click(refresh)
    fireEvent.click(write)
    expect(onRefresh).not.toHaveBeenCalled()
    expect(onWrite).not.toHaveBeenCalled()
  })
})
