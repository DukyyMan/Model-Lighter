import { evaluatePath, snapTime } from './camera-path.js';

/** Timeline clock. Drives the camera while playing or scrubbing. */
export class Player {
	/** @param {Studio} studio */
	constructor(studio) {
		this.studio = studio;
		this.time = 0;
		this.playing = false;
	}

	get animation() {
		return this.studio.state.animation;
	}

	/** Time of the last frame. A 6 s, 30 fps shot has frames 0 to 179. */
	get lastFrameTime() {
		const { duration, fps } = this.animation;
		return Math.max(0, Math.round(duration * fps) - 1) / fps;
	}

	play() {
		if (this.time >= this.lastFrameTime) this.time = 0;
		this.playing = true;
		this.applyPose();
		this.studio.emit('player');
	}

	pause() {
		if (!this.playing) return;
		this.playing = false;
		this.time = snapTime(this.time, this.animation.fps);
		this.studio.emit('player');
	}

	stop() {
		this.playing = false;
		this.seek(0);
	}

	toggle() {
		if (this.playing) this.pause();
		else this.play();
	}

	seek(time) {
		this.time = Math.max(0, Math.min(this.animation.duration, time));
		this.applyPose();
		this.studio.emit('player');
	}

	step(frames) {
		this.playing = false;
		const { fps } = this.animation;
		this.seek(Math.min(this.lastFrameTime, (Math.round(this.time * fps) + frames) / fps));
	}

	advance(dt) {
		if (!this.playing) return;
		const { duration, loop } = this.animation;
		this.time += Math.min(dt, 0.25); // A stalled tab should not skip half the shot.
		if (this.time >= duration) {
			if (loop) {
				this.time %= duration;
			} else {
				this.time = this.lastFrameTime;
				this.playing = false;
			}
		}
		this.applyPose();
		this.studio.emit('player');
	}

	/** Moves the camera and, if linked, the model's own animation to the current time. */
	applyPose(time = this.time) {
		const { viewer } = this.studio;
		const { keyframes, lookAt, syncModel } = this.animation;
		if (syncModel) viewer.setModelTime(time);
		const pose = evaluatePath(keyframes, time);
		if (!pose) return;
		if (lookAt.enabled && lookAt.point) {
			pose.target = viewer.resolvePoint(lookAt.point).toArray();
		}
		viewer.setPose(pose);
	}
}
