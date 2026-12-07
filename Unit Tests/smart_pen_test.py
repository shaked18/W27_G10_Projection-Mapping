import socket
import time

HOST = "0.0.0.0"
PORT = 5005

def run_smart_pen_test():
    sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
    sock.bind((HOST, PORT))
    sock.settimeout(0.5)  # Allowing Python to recive Ctrl+C every 0.5 seconds

    print(f"[SmartPen Unit Test] Listening on UDP {HOST}:{PORT}...", flush=True)
    print("Touch the sensor to send signals. Press Ctrl+C to finish and view summary.\n", flush=True)

    received_count = 0
    expected_seq = 1
    lost_packets = 0
    timestamps = []

    try:
        while True:
            try:
                data, addr = sock.recvfrom(1024)
            except socket.timeout:
                continue

            now = time.perf_counter()
            msg = data.decode("utf-8").strip()

            if msg.startswith("TOUCH,"):
                parts = msg.split(",")
                seq = int(parts[1])
                esp_ms = parts[2]

		# Sending ACK instantely to ESP32 to measure RTT
                ack_msg = f"ACK,{seq},{esp_ms}".encode("utf-8")
                sock.sendto(ack_msg, addr)

                if seq > expected_seq:
                    lost_packets += (seq - expected_seq)
                expected_seq = seq + 1

                received_count += 1
                timestamps.append(now)

                rate_str = ""
                if len(timestamps) >= 2:
                    dt = timestamps[-1] - timestamps[-2]
                    if dt > 0:
                        rate_str = f" | Instant rate: {1.0 / dt:.1f} msg/s"

                print(f"[Signal #{received_count}] seq={seq} from {addr[0]}{rate_str}", flush=True)

    except KeyboardInterrupt:
        print("\n--- SMART PEN COMMUNICATION TEST SUMMARY ---")
        print(f"Total signals received : {received_count}")
        print(f"Estimated packets lost : {lost_packets}")
        if len(timestamps) >= 2:
            total_time = timestamps[-1] - timestamps[0]
            avg_rate = (received_count - 1) / total_time if total_time > 0 else 0
            print(f"Average message rate   : {avg_rate:.2f} msg/s")
        print("Check ESP32 Serial Monitor for exact RTT / one-way latency (ms).")
    finally:
        sock.close()

if __name__ == "__main__":
    run_smart_pen_test()
