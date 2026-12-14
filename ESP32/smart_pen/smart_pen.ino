#include <WiFi.h>
#include <WiFiUdp.h>

// Smart pen firmware: sends "PEN,<seq>,<1 pressed | 0 released>" to src/main.py over UDP.

// WiFi network (same one as the computer)
const char* ssid = "YOUR_WIFI_SSID";
const char* password = "YOUR_WIFI_PASSWORD";

// Address of IPv4 for computer (We chose the ip in the same subnetwork as esp32) 
const char* pc_ip = "192.168.1.100";
const uint16_t pc_port = 5005;

const int TOUCH_PIN = 27;
const unsigned long DEBOUNCE_MS = 15;      // raise it if lines break up while pressing
const unsigned long SEND_INTERVAL_MS = 20;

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

  WiFi.setSleep(false);   // lower latency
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
  }

  // Send the current state all the time, so the PC also knows when the pen is
  // lifted, and a lost packet is corrected by the next one.
  static unsigned long lastSend = 0;
  if (millis() - lastSend >= SEND_INTERVAL_MS) {
    lastSend = millis();
    udp.beginPacket(pc_ip, pc_port);
    udp.printf("PEN,%u,%d", (unsigned)++packetSeq, stableState == LOW ? 1 : 0);
    udp.endPacket();
  }
}
