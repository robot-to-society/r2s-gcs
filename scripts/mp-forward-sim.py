#!/usr/bin/env python3
"""Dev-only stand-in for Mission Planner's MAVLink forward, to test RGCS monitor mode with SITL.

Mission Planner talks to the vehicles (GCS heartbeat, stream requests) and forwards what it hears
to RGCS. This script does the same: the SITLs send to VEHICLE_PORT (`--serial0
udpclient:127.0.0.1:VEHICLE_PORT`, or `scripts/sitl-docker.sh run ... --relay VEHICLE_PORT`), it
answers them as a GCS (SYSID 255), and copies every vehicle datagram plus its own heartbeat to
FORWARD (RGCS `[monitor] forward_listen`). Nothing from FORWARD is ever passed to a vehicle; any
datagram that comes back from it is logged, since RGCS in monitor mode must never send one.

    python3 -I scripts/mp-forward-sim.py [VEHICLE_PORT=14560] [FORWARD=127.0.0.1:14552]
"""
import selectors
import socket
import struct
import sys
import time

HOST = "127.0.0.1"
GCS_SYSID, GCS_COMPID = 255, 190
HEARTBEAT_ID, HEARTBEAT_EXTRA = 0, 50
REQUEST_DATA_STREAM_ID, REQUEST_DATA_STREAM_EXTRA = 66, 148
STREAM_RATE_HZ = 4
REQUEST_EVERY_S = 5.0


def x25(data: bytes) -> int:
    crc = 0xFFFF
    for b in data:
        tmp = b ^ (crc & 0xFF)
        tmp = (tmp ^ (tmp << 4)) & 0xFF
        crc = ((crc >> 8) ^ (tmp << 8) ^ (tmp << 3) ^ (tmp >> 4)) & 0xFFFF
    return crc


class Encoder:
    """MAVLink v1 frames from the GCS; ArduPilot accepts v1 on any link."""

    def __init__(self) -> None:
        self.seq = 0

    def frame(self, msg_id: int, extra: int, payload: bytes) -> bytes:
        head = bytes([len(payload), self.seq, GCS_SYSID, GCS_COMPID, msg_id])
        self.seq = (self.seq + 1) & 0xFF
        crc = x25(head + payload + bytes([extra]))
        return b"\xfe" + head + payload + struct.pack("<H", crc)

    def heartbeat(self) -> bytes:
        # custom_mode, type GCS (6), autopilot INVALID (8), base_mode, system_status ACTIVE, version 3
        return self.frame(HEARTBEAT_ID, HEARTBEAT_EXTRA, struct.pack("<IBBBBB", 0, 6, 8, 0, 4, 3))

    def request_all_streams(self, target: int) -> bytes:
        payload = struct.pack("<HBBBB", STREAM_RATE_HZ, target, 0, 0, 1)  # MAV_DATA_STREAM_ALL, start
        return self.frame(REQUEST_DATA_STREAM_ID, REQUEST_DATA_STREAM_EXTRA, payload)


def sysid_of(datagram: bytes):
    if len(datagram) > 5 and datagram[0] == 0xFD:
        return datagram[5]
    if len(datagram) > 3 and datagram[0] == 0xFE:
        return datagram[3]
    return None


def parse_forward(arg: str):
    host, _, port = arg.rpartition(":")
    return (host or HOST, int(port))


def main() -> None:
    vehicle_port = int(sys.argv[1]) if len(sys.argv) > 1 else 14560
    forward = parse_forward(sys.argv[2]) if len(sys.argv) > 2 else (HOST, 14552)
    vehicles = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    vehicles.bind((HOST, vehicle_port))
    out = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    out.bind((HOST, 0))
    sel = selectors.DefaultSelector()
    sel.register(vehicles, selectors.EVENT_READ, "vehicle")
    sel.register(out, selectors.EVENT_READ, "forward")
    enc = Encoder()
    peers: dict = {}  # addr -> sysid
    forwarded = returned = 0
    next_tick = 0.0
    print(f"[mp-sim] vehicles -> udp:{vehicle_port}, forward -> udp:{forward[0]}:{forward[1]}", flush=True)
    while True:
        now = time.monotonic()
        if now >= next_tick:
            next_tick = now + 1.0
            hb = enc.heartbeat()
            out.sendto(hb, forward)
            for addr, sysid in peers.items():
                vehicles.sendto(hb, addr)
                if int(now) % int(REQUEST_EVERY_S) == 0:
                    vehicles.sendto(enc.request_all_streams(sysid), addr)
            if int(now) % 10 == 0:
                print(f"[mp-sim] vehicles {sorted(peers.values())}, forwarded {forwarded}, from RGCS {returned}", flush=True)
        for key, _ in sel.select(timeout=max(0.0, next_tick - time.monotonic())):
            data, addr = key.fileobj.recvfrom(65535)
            if key.data == "forward":
                returned += 1
                print(f"[mp-sim] WARNING: {len(data)} bytes came back from {addr[0]}:{addr[1]}", flush=True)
                continue
            if addr not in peers and sysid_of(data) is not None:
                peers[addr] = sysid_of(data)
                print(f"[mp-sim] vehicle SYSID {peers[addr]} at {addr[0]}:{addr[1]}", flush=True)
                vehicles.sendto(enc.request_all_streams(peers[addr]), addr)
            out.sendto(data, forward)
            forwarded += 1


if __name__ == "__main__":
    main()
