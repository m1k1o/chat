/*!
 * Falling Snow, by kirupa
 *
 * Add it:  https://www.kirupa.com/html5/the_falling_snow_effect.htm
 * How it works:  https://www.kirupa.com/html5/how_the_falling_snow_effect_works.htm
 *
 * Use it from a script tag, with optional data- attributes for the settings:
 *
 *   <script src="falling-snow.js" data-count="80" data-color="#ffffff" defer></script>
 *
 * Or call it yourself (this is what an inline copy of this code needs):
 *
 *   const snow = fallingSnow({ count: 80, color: "#ffffff" });
 *   snow.stop();  snow.start();  snow.toggle();  snow.destroy();
 *
 * MIT License. Copyright (c) Kirupa Chinnathambi.
 * Permission is hereby granted, free of charge, to any person obtaining a copy of this software
 * and associated documentation files (the "Software"), to deal in the Software without
 * restriction, including without limitation the rights to use, copy, modify, merge, publish,
 * distribute, sublicense, and/or sell copies of the Software, and to permit persons to whom the
 * Software is furnished to do so, subject to the following conditions: The above copyright
 * notice and this permission notice shall be included in all copies or substantial portions of
 * the Software. THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND.
 */
(function () {
  "use strict";

  const defaults = {
    count: 50,          // how many snowflakes fall
    color: "#ffffff",   // the snowflakes' color (circle and flake shapes)
    size: 10,           // each snowflake's size, in pixels
    shape: "circle",    // "circle", "flake", or "image"
    image: "",          // the image's URL when shape is "image"
    speed: 1,           // 2 falls twice as fast, 0.5 half as fast
    sway: 1,            // how far the snowflakes drift side to side (0 falls straight down)
    opacity: 0.4,       // how opaque the snowflakes are (with randomOpacity, the most opaque one gets)
    randomOpacity: true, // give each snowflake its own random transparency, or make them all match
    container: null,    // an element or CSS selector to snow inside (empty snows over the whole page)
    button: false,      // show a button that lets visitors stop and restart the snow
    zIndex: 1000        // how high the snow sits above the rest of the page
  };

  // At 60 frames per second, one frame lasts about 16.67 milliseconds
  const frameDuration = 1000 / 60;

  const flakeShape =
    '<svg viewBox="0 0 24 24" width="100%" height="100%" fill="none" stroke="currentColor" ' +
    'stroke-width="2.2" stroke-linecap="round" aria-hidden="true">' +
    '<path d="M12 2v20M3.3 7l17.4 10M3.3 17L20.7 7M9.2 3.5L12 5.8l2.8-2.3M9.2 20.5l2.8-2.3 2.8 2.3' +
    'M3.2 10.1l3.4-1.2-.6-3.5M3.2 13.9l3.4 1.2-.6 3.5M20.8 10.1l-3.4-1.2.6-3.5M20.8 13.9l-3.4 1.2.6 3.5"/></svg>';

  //
  // Each snowflake remembers its own speed, position, and where it is in its sway
  //
  class Snowflake {
    constructor(element, speed, xPos, yPos, opacity, randomOpacity) {
      this.element = element;
      this.speed = speed;
      this.xPos = xPos;
      this.yPos = yPos;
      this.scale = 1;

      this.counter = 0;
      this.sign = Math.random() < 0.5 ? 1 : -1;

      // somewhere between 10% and 100% of the opacity setting, or exactly it
      this.element.style.opacity = randomOpacity ? opacity * (0.1 + Math.random()) / 1.1 : opacity;
    }

    update(delta, sway, height) {
      // using some trigonometry to determine our x and y position
      this.counter += (this.speed / 5000) * delta;
      this.xPos += (sway * this.sign * this.speed * Math.cos(this.counter) * delta) / 40;
      this.yPos += (Math.sin(this.counter) / 40 + this.speed / 30) * delta;
      this.scale = 0.5 + Math.abs((10 * Math.cos(this.counter)) / 20);

      this.element.style.transform =
        `translate3d(${Math.round(this.xPos)}px, ${Math.round(this.yPos)}px, 0) scale(${this.scale})`;

      // if the snowflake falls below the bottom, move it back to the top
      if (this.yPos > height) {
        this.yPos = -50;
      }
    }
  }

  // A number between -offset and (size + offset)
  function getPosition(offset, size) {
    return Math.round(-1 * offset + Math.random() * (size + 2 * offset));
  }

  function toNumber(value, fallback, min, max) {
    const number = Number(value);
    if (value === "" || value === null || value === undefined || !Number.isFinite(number)) {
      return fallback;
    }
    return Math.min(max, Math.max(min, number));
  }

  function readSettings(options) {
    const settings = Object.assign({}, defaults, options);
    settings.count = Math.round(toNumber(settings.count, defaults.count, 0, 2000));
    settings.size = toNumber(settings.size, defaults.size, 1, 200);
    settings.speed = toNumber(settings.speed, defaults.speed, 0, 20);
    settings.sway = toNumber(settings.sway, defaults.sway, 0, 20);
    settings.opacity = toNumber(settings.opacity, defaults.opacity, 0, 1);
    settings.zIndex = Math.round(toNumber(settings.zIndex, defaults.zIndex, -2147483647, 2147483647));
    settings.button = settings.button === true || settings.button === "true" || settings.button === "";
    settings.randomOpacity = !(settings.randomOpacity === false || settings.randomOpacity === "false");
    if (!["circle", "flake", "image"].includes(settings.shape)) {
      settings.shape = defaults.shape;
    }
    if (settings.shape === "image" && !settings.image) {
      settings.shape = defaults.shape;
    }
    return settings;
  }

  function createSnowflakeElement(settings) {
    let element;
    if (settings.shape === "image") {
      element = document.createElement("img");
      element.src = settings.image;
      element.alt = "";
      element.draggable = false;
      element.style.height = "auto";
    } else {
      element = document.createElement("span");
      if (settings.shape === "flake") {
        element.innerHTML = flakeShape;
        element.style.color = settings.color;
      } else {
        element.style.borderRadius = "50%";
        element.style.backgroundColor = settings.color;
      }
      element.style.height = settings.size + "px";
    }
    element.style.cssText += "position: absolute; left: 0; top: 0; display: block; margin: 0; " +
      "will-change: transform; width: " + settings.size + "px";
    return element;
  }

  //
  // It all starts here...
  //
  function fallingSnow(options) {
    const settings = readSettings(options || {});
    const pageWide = !settings.container;
    const host = pageWide ? document.body :
      (typeof settings.container === "string" ? document.querySelector(settings.container) : settings.container);

    if (!host) {
      throw new Error("fallingSnow: couldn't find the container " + settings.container);
    }

    // The layer that holds all of our snowflakes covers the page or the container
    const layer = document.createElement("div");
    layer.setAttribute("aria-hidden", "true");
    layer.className = "falling-snow";
    layer.style.cssText = `position: ${pageWide ? "fixed" : "absolute"}; inset: 0; overflow: hidden; ` +
      `pointer-events: none; user-select: none; z-index: ${settings.zIndex};` +
      (pageWide ? "" : " border-radius: inherit;");

    if (!pageWide && getComputedStyle(host).position === "static") {
      host.style.position = "relative";
    }
    host.appendChild(layer);

    let width = layer.clientWidth;
    let height = layer.clientHeight;
    let resetPosition = false;
    let animationID = null;
    let previousTime;
    let enabled = true;
    let destroyed = false;

    const reduceMotionQuery = matchMedia("(prefers-reduced-motion: reduce)");

    // Clone our snowflake as many times as we need, each with its own position and speed
    const template = createSnowflakeElement(settings);
    const snowflakes = [];

    for (let i = 0; i < settings.count; i++) {
      const clone = template.cloneNode(true);
      layer.appendChild(clone);

      const snowflake = new Snowflake(clone, 5 + Math.random() * 40,
        getPosition(50, width), getPosition(50, height), settings.opacity, settings.randomOpacity);
      snowflakes.push(snowflake);
    }

    // An optional button so people can stop the snow (WCAG 2.2.2 Pause, Stop, Hide)
    let button = null;
    if (settings.button) {
      button = document.createElement("button");
      button.type = "button";
      button.className = "falling-snow-button";
      button.style.cssText = `position: ${pageWide ? "fixed" : "absolute"}; right: 12px; bottom: 12px; ` +
        `z-index: ${settings.zIndex + 1}; font: 600 14px/1 system-ui, sans-serif; color: #1e2933; ` +
        "background: #ffffff; border: 2px solid #1e2933; border-radius: 8px; padding: 8px 12px; cursor: pointer;";
      button.addEventListener("click", toggle);
      host.appendChild(button);
    }

    function moveSnowflakes(currentTime) {
      // the first frame after starting has no earlier frame to compare against
      if (previousTime === undefined) {
        previousTime = currentTime;
      }

      // how many 60fps frames' worth of time have passed, capped at 3 so a hiccup doesn't make every
      // snowflake jump, and scaled by the speed setting
      const delta = Math.min((currentTime - previousTime) / frameDuration, 3) * settings.speed;
      previousTime = currentTime;

      if (resetPosition) {
        width = layer.clientWidth;
        height = layer.clientHeight;

        for (const snowflake of snowflakes) {
          snowflake.xPos = getPosition(50, width);
          snowflake.yPos = getPosition(50, height);
        }
        resetPosition = false;
      }

      for (const snowflake of snowflakes) {
        snowflake.update(delta, settings.sway, height);
      }

      animationID = requestAnimationFrame(moveSnowflakes);
    }

    // Start or stop the snow based on the motion preference, the button, and the page's visibility
    function updateAnimationState() {
      const visible = enabled && !reduceMotionQuery.matches;
      layer.style.display = visible ? "block" : "none";

      if (button) {
        button.hidden = reduceMotionQuery.matches;
        button.textContent = enabled ? "Stop snow" : "Let it snow";
        button.setAttribute("aria-pressed", String(!enabled));
      }

      const shouldAnimate = visible && document.visibilityState === "visible";

      if (shouldAnimate && animationID === null) {
        previousTime = undefined;
        animationID = requestAnimationFrame(moveSnowflakes);
      } else if (!shouldAnimate && animationID !== null) {
        cancelAnimationFrame(animationID);
        animationID = null;
      }
    }

    // Batch resizes: note that one happened, and reposition on the next frame
    function setResetFlag() {
      resetPosition = true;
    }

    const resizeObserver = typeof ResizeObserver === "function" ? new ResizeObserver(setResetFlag) : null;
    if (resizeObserver) {
      resizeObserver.observe(layer);
    } else {
      window.addEventListener("resize", setResetFlag);
    }
    reduceMotionQuery.addEventListener("change", updateAnimationState);
    document.addEventListener("visibilitychange", updateAnimationState);

    function start() {
      if (!destroyed) {
        enabled = true;
        updateAnimationState();
      }
    }

    function stop() {
      if (!destroyed) {
        enabled = false;
        updateAnimationState();
      }
    }

    function toggle() {
      if (enabled) {
        stop();
      } else {
        start();
      }
    }

    function destroy() {
      if (destroyed) {
        return;
      }
      if (animationID !== null) {
        cancelAnimationFrame(animationID);
        animationID = null;
      }
      destroyed = true;
      if (resizeObserver) {
        resizeObserver.disconnect();
      } else {
        window.removeEventListener("resize", setResetFlag);
      }
      reduceMotionQuery.removeEventListener("change", updateAnimationState);
      document.removeEventListener("visibilitychange", updateAnimationState);
      layer.remove();
      if (button) {
        button.remove();
      }
    }

    updateAnimationState();

    return {
      start,
      stop,
      toggle,
      destroy,
      get running() {
        return animationID !== null;
      },
      settings: Object.freeze(Object.assign({}, settings))
    };
  }

  fallingSnow.defaults = Object.freeze(Object.assign({}, defaults));
  window.fallingSnow = fallingSnow;

  // Loaded from a <script src="..."> tag? Start snowing with its data- attributes as the settings.
  const script = document.currentScript;

  if (script && script.src && script.dataset.autostart !== "false") {
    const data = script.dataset;
    const options = {};
    for (const key of Object.keys(defaults)) {
      if (data[key] !== undefined) {
        options[key] = data[key];
      }
    }

    const begin = () => {
      fallingSnow.auto = fallingSnow(options);
    };

    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", begin);
    } else {
      begin();
    }
  }
})();
