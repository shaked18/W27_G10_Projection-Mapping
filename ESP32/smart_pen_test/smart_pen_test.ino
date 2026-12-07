#include <WiFi.h>
#include <WiFiUdp.h>

// WiFi it has been tested for
const char* ssid = "YOUR_WIFI_SSID";
const char* password = "YOUR_WIFI_PASSWORD";

// Address of IPv4 for computer (We chose the ip in the same subnetwork as esp32) 
const char* pc_ip = "192.168.1.100";
const uint16_t pc_port = 5005;

const int TOUCH_PIN = 27;
const unsigned long DEBOUNCE_MS = 50; // אם המתג קשיח במיוחד, ניתן להעלות ל-60

WiFiUDP udp;
bool lastRawState = HIGH;      // last call from Pin.
bool stableState = HIGH;       // The stable state of switch (HIGH = released, LOW = pressed)
unsigned long lastDebounceTime = 0;
uint32_t packetSeq = 0;

void setup() {
  Serial.begin(115200);
  pinMode(TOUCH_PIN, INPUT_PULLUP);

  WiFi.mode(WIFI_STA);
  WiFi.begin(ssid, password);
  Serial.print("Connecting to WiFi");
  while (WiFi.status() != WL_CONNECTED) {
    delay(300);
    Serial.print(".");
  }
  Serial.println("\nConnected! ESP32 IP: " + WiFi.localIP().toString());

  // Open local port to get ACK from computer in order to test latency
  udp.begin(pc_port);
}

void loop() {
  bool rawState = digitalRead(TOUCH_PIN);

  // For evey change or shake (while pressing or releasing), zeroing the stable timer
  if (rawState != lastRawState) {
    lastDebounceTime = millis();
    lastRawState = rawState;
  }

  // Updating state only after the signle is totally stable for DEBOUNCE_MS
  if ((millis() - lastDebounceTime) >= DEBOUNCE_MS && rawState != stableState) {
    stableState = rawState;

    // Sending a message only in the trasition from stable state to pressed state
    if (stableState == LOW) {
      packetSeq++;
      unsigned long sendTime = millis();

      String payload = "TOUCH," + String(packetSeq) + "," + String(sendTime);

      udp.beginPacket(pc_ip, pc_port);
      udp.print(payload);
      udp.endPacket();

      Serial.println("Sent: " + payload);
    }
  }

  // Checking ACK
  int packetSize = udp.parsePacket();
  if (packetSize) {
    char incoming[64];
    int len = udp.read(incoming, sizeof(incoming) - 1);
    if (len > 0) {
      incoming[len] = '\0';
      unsigned long origTime = 0;
      uint32_t ackSeq = 0;
      if (sscanf(incoming, "ACK,%u,%lu", &ackSeq, &origTime) == 2) {
        unsigned long rtt = millis() - origTime;
        Serial.printf("ACK #%u | RTT: %lu ms (est. one-way: %.1f ms)\n", ackSeq, rtt, rtt / 2.0);
      }
    }
  }
}
