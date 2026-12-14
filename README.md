## Projection Mapping Project by : Shiraz Shmulman, Matan Gerstman, Shaked Adi
  
## Details about the project
This project uses a projector and a camera to create interactive experiences that connect the physical and digital worlds in real-time. A web app (p5.js + p5.mapper) hosts several mini-games that are projection-mapped onto real objects and walls: each game is warped onto a shape (quad, triangle, polygon or Bezier curve) calibrated to the object. At startup the projector shows ArUco markers so the camera can find where the projection is. Additionally, the system includes a smart pen that converts physical drawing actions into live digital projections.

Quick start: projector in Extend mode, USB camera plugged in, then `python web/launch.py`: the projection opens fullscreen on the projector and the controls in a window on the laptop. See [web/README.md](web/README.md).
 
## Folder description :
* web: the projection-mapping web app (games, shape calibration, camera marker calibration).
* legacy: archived first version (Python/OpenCV desktop app with Breakout and Snake) and its tests.
* ESP32: source code for the esp side (firmware).
* Documentation: wiring diagram + basic operating instructions
* Unit Tests: tests for individual hardware components (input / output devices)
* flutter_app : dart code for our Flutter app.
* Parameters: contains description of parameters and settings that can be modified IN YOUR CODE
* Assets: link to 3D printed parts, Audio files used in this project, Fritzing file for connection diagram (FZZ format) etc

## ESP32 SDK version used in this project: 

## Arduino/ESP32 libraries used in this project:
- WiFi (built-in with esp32 Arduino core)
- WiFiUdp (built-in with esp32 Arduino core)

## Connection diagram:

## Project Poster:
 
This project is part of ICST - The Interdisciplinary Center for Smart Technologies, Taub Faculty of Computer Science, Technion
https://icst.cs.technion.ac.il/
