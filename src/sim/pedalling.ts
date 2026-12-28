/**
 * How fast the rider's legs turn. The bike reacts to the first sign of effort, but a cadence
 * sensor needs a turn or two before it can say anything (and some setups have none), so the legs
 * set off with the bike and settle on the measured cadence as soon as there is one.
 */
export class Pedalling {
  /** Legs, rpm. */
  rpm = 0;
  /** A real cadence has arrived since the rider last stood still. */
  private measured = false;

  update(dt: number, power: number, cadence: number, speed: number, hasCadence: boolean) {
    if (cadence >= 1) this.measured = true;
    else if (speed < 0.3 && power < 1) this.measured = false;
    let goal = cadence;
    // Once the sensor has spoken, silence means coasting.
    if (cadence < 1) goal = power >= 5 && !(hasCadence && this.measured) ? Math.min(90, 55 + speed * 3.5) : 0;
    this.rpm += (goal - this.rpm) * (1 - Math.exp(-dt * (goal > this.rpm ? 9 : 6)));
    if (goal === 0 && this.rpm < 2) this.rpm = 0;
    return this.rpm;
  }
}
