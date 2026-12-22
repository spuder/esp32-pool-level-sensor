# ESP32 pool level sensor

A DIY pool water level sensor for Home Assistant. It's built to catch winter leaks without opening the pool cover.

**[Watch it go together in 3D](https://spuder.github.io/esp32-pool-level-sensor/)**

[![The case going together, then the box closing and the probe dropping into the pool](docs/img/assembly.gif)](https://spuder.github.io/esp32-pool-level-sensor/)

> [!WARNING]
> The power supply runs on mains voltage next to a pool. Have an electrician wire the cord, plug it into a GFCI-protected outlet, and keep the mains wires away from the low-voltage side.

> [!NOTE]
> **Status: design stage.** Nothing here has been printed or powered up yet. The inside of the box and some board outlines are estimates. The ESPHome config compiles with ESPHome 2026.12.2, but hasn't run on hardware.

## How it works

A submersible pressure probe sits near the pool floor and sends the water depth as a 4–20 mA current. A 150 Ω resistor turns that into 0.6–3.0 V, an ADS1115 measures it, and an ESP32-C3 reports the level to Home Assistant through ESPHome.

A current outside 3.8–20.5 mA is reported as a probe fault, so a broken wire doesn't look like an empty pool.

## Parts

The priced parts come to about $166, without the optional status light. Prices are rough figures from December 2026.

| Part | Qty | About | Notes | Where |
|---|---|---|---|---|
| Submersible level probe, 0–1 m, 4–20 mA, 24 V, 316L, 10 m cable | 1 | $70 | Pick the 1 m range and 10 m cable options. Ask the seller to confirm that the cable is vented, because the listing doesn't say. 316L steel suits a salt-water pool. | [eBay listing](https://www.ebay.com/itm/128263705993?var=429676825167) |
| ESP32-C3 SuperMini | 1 | $8 | Any clone with the usual 18 × 22.5 mm outline. | [Search Amazon](https://www.amazon.com/s?k=ESP32-C3+SuperMini) |
| ADS1115 16-bit ADC module | 1 | $6 | Reads the probe signal over I²C. | [Amazon listing](https://www.amazon.com/dp/B0DZSP4CG8) |
| Mean Well HDR-15-24 power supply | 1 | $19 | 24 V, 0.63 A, 17.5 mm wide. A 100 mm deep supply such as the MDR-20-24 won't fit this box. | [Amazon listing](https://www.amazon.com/HDR-15-24-0-63A-AC-DC-Power-Supply/dp/B0DGTK45RY) |
| Buck converter, 24 V to 5 V | 1 | $4 | Input rated for 28 V or more. Many small ones stop at 24 V. | [Search Amazon](https://www.amazon.com/s?k=buck+converter+36V+input+5V+output+module) |
| Resistor, 150 Ω, 0.1%, 25 ppm or better | 1 | $5 | Turns the loop current into a voltage. | [Search Amazon](https://www.amazon.com/s?k=150+ohm+0.1+precision+metal+film+resistor) |
| Resistor, 27 kΩ, and capacitor, 100 nF | 1 each | $6 | Input protection and filter. | [Search Amazon](https://www.amazon.com/s?k=resistor+capacitor+assortment+kit) |
| Double-sided perf board, 4 × 6 cm | 1 | $8 | Comes in this mixed set. The tray only fits this size. | [Amazon listing](https://a.co/d/0eRmu2XF) |
| Screw terminal, 4-way, 5.08 mm | 1 | $6 |  | [Search Amazon](https://www.amazon.com/s?k=5.08mm+4+pin+PCB+screw+terminal) |
| Pin headers and sockets, 2.54 mm | 1 set | – | So the ESP32 and ADS1115 unplug. | [Search Amazon](https://www.amazon.com/s?k=2.54mm+male+female+pin+header+kit) |
| Inline fuse holder and 250 mA fuse | 1 | – | Goes in the +24 V wire. | [Search Amazon](https://www.amazon.com/s?k=inline+fuse+holder+5x20mm+250mA+fuse) |
| XINYIELE SH-4WAY waterproof box | 1 | $18 | 130 × 200 × 100 mm outside, with the DIN rail and glands. | [Amazon listing](https://a.co/d/0dh8q82D) |
| Breather vent, M12, ePTFE | 1 | $8 | The probe's vent tube needs air at outside pressure. | [Search Amazon](https://www.amazon.com/s?k=M12+waterproof+breathable+vent+plug) |
| Indicating silica gel packets | 1 | $8 | Keeps the vent tube dry. | [Search Amazon](https://www.amazon.com/s?k=indicating+silica+gel+packets) |
| PETG filament | about 50 g | – | For the tray, lid and slot blank. |  |
| Outdoor-rated power cord and hookup wire | as needed | – | Sized for the gland and the supply's terminals. |  |
| Optional: status light, 22 mm, red/green, common anode, 12–24 V | 1 | $16 | The model doesn't include it. Needs a 22 mm hole in the box. | [Amazon listing](https://a.co/d/00n9oVNP) |
| Optional: 2 N-MOSFETs, with 100 Ω and 100 kΩ resistors | 2 of each | $6 | Drives the status light. | [Search Amazon](https://www.amazon.com/s?k=2N7000+MOSFET+TO-92) |

## Wiring

![Wiring diagram](docs/img/wiring.svg)

| From | To |
|---|---|
| Supply +24 V, through the fuse | Terminal 1, which joins terminal 3 and the buck converter's input |
| Supply 0 V | Terminal 2, common ground |
| Probe red | Terminal 3 |
| Probe black | Terminal 4 |
| Terminal 4 | 150 Ω to ground, and 27 kΩ to ADS1115 A0 |
| ADS1115 A0 | 100 nF to ground |
| Buck converter 5 V | ESP32 5V pin |
| ESP32 3V3 | ADS1115 V |
| ESP32 GPIO5 | ADS1115 SDA |
| ESP32 GPIO6 | ADS1115 SCL |
| ADS1115 ADDR | Ground (address 0x48) |
| ESP32 GPIO3 and GPIO4 (optional) | Red and green MOSFET gates, each through 100 Ω with 100 kΩ to ground |

- Set the buck converter to 5 V with a meter before you connect the ESP32.
- Don't connect USB and the 24 V supply at the same time.
- Leave the probe's vent tube open inside the box, next to the breather vent and silica gel.

## Print the case

| File | What it is |
|---|---|
| [`hardware/print-all.3mf`](hardware/print-all.3mf) | All three prints, laid out with settings |
| [`hardware/case-tray.stl`](hardware/case-tray.stl) | Tray with the rail latch |
| [`hardware/case-lid.stl`](hardware/case-lid.stl) | Lid |
| [`hardware/slot-blank.stl`](hardware/slot-blank.stl) | Covers the unused part of the breaker slot |
| [`hardware/assembly.step`](hardware/assembly.step) | The whole assembly, for editing in CAD |

Use PETG. The parts are meant to print without supports, with the flat outer face on the bed.

**Measure before you print:**

- Your perf board should be 40 × 60 mm.
- The front of the rail should be about 27.5 mm from the back of the box, and the back of the inner panel about 74 mm.
- The breaker slot is drawn at 72 × 46 mm. If yours differs, the slot blank won't fit.

Print the tray first and try its latch on the rail.

## Set up the ESP32

1. Install [ESPHome](https://esphome.io/).
2. Copy `firmware/secrets.example.yaml` to `firmware/secrets.yaml` and fill it in.
3. At the top of `firmware/pool-level-sensor.yaml`, set the probe's range and your measured shunt resistance.
4. Flash it over USB:

   ```sh
   esphome run firmware/pool-level-sensor.yaml
   ```

Home Assistant then gets the water level, a low-water alert, a probe fault alert and an adjustable threshold. The first reading takes about 30 seconds, then it updates every 5 minutes.

Check the reading in a bucket at two known depths before the probe goes in the pool.

## Edit the site

The site is plain HTML in `docs/`, with [three.js](https://threejs.org/) included. Pushing to `main` publishes it. To preview it:

```sh
python3 -m http.server -d docs
```

## License

[MIT](LICENSE). three.js has its own MIT license in `docs/vendor/three/LICENSE`.
