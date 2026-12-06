/*
* class: ErrorMeterOverlay (extends PIXI.Container)
* responsible for calculating & displaying combo, score, HP, accuracy...
* 
* Construct params
*   windowfield: {width, height} in real pixels
*   r300, r100, r50: hit judgement window radius (in milliseconds)
*/

// Hit-error meter overlay (ES module).
import * as PIXI from '../lib/pixi.mjs';
    class ErrorMeter extends PIXI.Container {
        constructor(r300, r100, r50) {
            super();

            const barheight = 220;
            const color300 = 0x66ccff;
            const color100 = 0x88b300;
            const color50 = 0xffcc22;
            this.lscale = barheight / 2 / r50; // pixel per millisecond

            // Helper to create a bar piece
            const newbarpiece = (height, tint) => {
                let piece = new PIXI.Sprite(Skin["errormeterbar.png"]);
                piece.width = 2;
                piece.height = height;
                piece.tint = tint;
                piece.anchor.set(0.5);
                piece.x = 0;
                piece.y = 0;
                return piece;
            };

            this.addChild(newbarpiece(barheight, color50));
            this.addChild(newbarpiece(barheight * r100 / r50, color100));
            this.addChild(newbarpiece(barheight * r300 / r50, color300));

            let centerline = new PIXI.Sprite(Skin["errormeterbar.png"]);
            centerline.width = 5;
            centerline.height = 2;
            centerline.anchor.set(0, 0.5);
            centerline.tint = color300;
            centerline.x = 0;
            centerline.y = 0;
            this.addChild(centerline);

            this.avgmarker = new PIXI.Sprite(Skin["reversearrow.png"]);
            this.avgmarker.scale.set(0.08);
            this.avgmarker.anchor.set(0.5);
            this.avgmarker.x = -8;
            this.avgmarker.y = 0;
            this.addChild(this.avgmarker);

            this.ticks = [];
            this.poolsize = 20;
            for (let i = 0; i < this.poolsize; ++i) {
                let tick = new PIXI.Sprite(Skin["errormeterindicator.png"]);
                tick.scale.set(0.2);
                tick.anchor.set(0, 0.5);
                tick.alpha = 0;
                tick.t0 = -23333;
                tick.faded = true; // alpha settled at 0: nothing to update
                tick.x = 2;
                this.ticks.push(tick);
                this.addChild(tick);
            }
            this.poolptr = 0;
            this.avgerror = 0;
        }

        update(time) {
            // The exponential never reaches 0, so every tick used to get a
            // new alpha (and a vertex update) every frame forever. Below
            // 1/512 it is invisible at 8-bit color: snap to 0 and stop.
            for (let i = 0; i < this.poolsize; ++i) {
                const tick = this.ticks[i];
                if (tick.faded) continue;
                let a = Math.exp(-(time - tick.t0) / 1000);
                if (a < 1 / 512) {
                    a = 0;
                    tick.faded = true;
                }
                tick.alpha = a;
            }
        }

        hit(hiterror, time) {
            let tick = this.ticks[this.poolptr];
            this.poolptr = (this.poolptr + 1) % this.poolsize;
            tick.t0 = time;
            tick.faded = false;
            tick.y = hiterror * this.lscale;
            this.avgerror = this.avgerror * 0.9 + hiterror * 0.1;
            this.avgmarker.y = this.avgerror * this.lscale;
        }
    }

    // One meter at the bottom center, as in osu!: the vertical meter
    // turned a quarter, so early hits land left of the center line and late
    // ones right of it, with the ticks above the bar and the average marker
    // below it.
    class ErrorMeterOverlay extends PIXI.Container {
        constructor(windowfield, r300, r100, r50) {
            super();
            this.bar = new ErrorMeter(r300, r100, r50);
            this.bar.rotation = -Math.PI / 2;
            this.record = [];
            this.addChild(this.bar);
            this.resize(windowfield);
        }

        resize(windowfield) {
            this.bar.x = windowfield.width / 2;
            this.bar.y = windowfield.height - 22;
        }

        hit(hiterror, time) {
            this.bar.hit(hiterror, time);
            this.record.push(hiterror);
        }

        update(time) {
            this.bar.update(time);
        }

        destroy(options) {
            super.destroy(options);
        }
    }

    export default ErrorMeterOverlay;
