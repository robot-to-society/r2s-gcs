// REST calls on the vehicle list itself (not on the vehicle: nothing is sent over MAVLink).
import { apiFetch } from '../../shared/api/client'

/** Drops a lost vehicle from the server's list; it comes back when heard again. */
export const forgetVehicle = (sysid: number) => apiFetch(`/api/vehicles/${sysid}`, { method: 'DELETE' })
