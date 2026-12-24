/* ---------- Token race ---------- */
function setUpRace() {
  const words = 'This change reads the config file on every request. Move the read to startup and pass the parsed result in, so each request skips the disk. The new test covers a missing file but not an empty one, so add that case before you merge.'.split(' ');
  const lanes = [[document.getElementById('cpu'), 5], [document.getElementById('npu'), 20]];
  const show = (seconds) => lanes.forEach(([el, rate]) => {
    el.textContent = words.slice(0, Math.floor(seconds * rate)).join(' ');
  });
  const button = document.getElementById('run');
  show(1.6);
  button.addEventListener('click', () => {
    const start = performance.now();
    button.disabled = true;
    const timer = setInterval(() => {
      const seconds = (performance.now() - start) / 1000;
      show(seconds);
      if (seconds * 5 >= words.length) {
        clearInterval(timer);
        button.disabled = false;
        button.textContent = 'Race again';
      }
    }, 50);
  });
}

document.querySelectorAll('.bar').forEach((el) => {
  el.innerHTML = Array.from({ length: 20 }, (_, i) => `<i${i < el.dataset.on ? ' class="on"' : ''}></i>`).join('');
});
setUpRace();
