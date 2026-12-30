const content = document.getElementById('content');
const status = document.getElementById('status');
const save = document.getElementById('save');
const play = document.getElementById('play');
const sections = ['Waves', 'XP & unlocks', 'Object rotation', 'Run preview'];
const nav = document.querySelector('nav');
let section = sections[0];
let config;
let revision;
let dirty = false;
let saving = false;
let seed = 42;

function node(tag, text, className) {
  const element = document.createElement(tag);
  if (text !== undefined) element.textContent = text;
  if (className) element.className = className;
  return element;
}

function message(text, error = false) {
  status.textContent = text;
  status.dataset.error = error;
}

function refreshActions() {
  save.disabled = !config || !dirty || saving;
  play.disabled = !config || dirty || saving;
}

function changed() {
  dirty = true;
  refreshActions();
  message('Unsaved changes. Save to enable playtesting.');
}

function button(text, action, disabled = false) {
  const element = node('button', text);
  element.type = 'button';
  element.disabled = disabled;
  element.onclick = action;
  return element;
}

function mutate(action) {
  action();
  changed();
  render();
}

function field(label, record, key, options, afterChange) {
  const wrapper = node('label', label);
  const input = node(Array.isArray(options) ? 'select' : 'input');
  if (Array.isArray(options)) {
    for (const [value, name] of options) {
      const option = node('option', name);
      option.value = value ?? '';
      input.append(option);
    }
  } else {
    Object.assign(input, options);
  }
  input.value = record[key] ?? '';
  input.addEventListener(afterChange ? 'change' : 'input', () => {
    const previous = record[key];
    record[key] = input.type === 'number' ? input.valueAsNumber : input.value;
    if (Array.isArray(options) && input.value === '') record[key] = null;
    changed();
    afterChange?.(previous);
  });
  wrapper.append(input);
  return wrapper;
}

function number(label, record, key, min = 0, step = 1, max = undefined) {
  const options = { type: 'number', min, step };
  if (max !== undefined) options.max = max;
  return field(label, record, key, options);
}

function panel(title, description) {
  const box = node('section', undefined, 'panel');
  box.append(node('h2', title));
  if (description) box.append(node('p', description));
  content.append(box);
  return box;
}

function waveRows(box, waves, label, minimum) {
  const pools = [[null, 'None'], ...config.objectPools.map(pool => [pool.id, pool.id])];
  waves.forEach((wave, index) => {
    const row = node('div', undefined, 'row');
    function move(delta) {
      const destination = index + delta;
      mutate(() => { [waves[index], waves[destination]] = [waves[destination], waves[index]]; });
    }
    row.append(
      node('strong', label + ' ' + (index + 1)),
      number('UFOs', wave, 'ufos', 0, 1, 50),
      number('Ground aliens', wave, 'aliens', 0, 1, 50),
      number('Enemy health ×', wave, 'healthMultiplier', 0.1, 'any', 20),
      field('Object pool', wave, 'objectPool', pools),
      button('↑', () => move(-1), index === 0),
      button('↓', () => move(1), index === waves.length - 1),
      button('Duplicate', () => mutate(() => waves.splice(index + 1, 0, { ...wave })), waves.length >= 100),
      button('Remove', () => mutate(() => waves.splice(index, 1)), waves.length <= minimum),
    );
    row.children[5].setAttribute('aria-label', 'Move ' + label + ' ' + (index + 1) + ' up');
    row.children[6].setAttribute('aria-label', 'Move ' + label + ' ' + (index + 1) + ' down');
    box.append(row);
  });
  box.append(button('Add ' + label.toLowerCase(), () => mutate(() =>
    waves.push({ ufos: 1, aliens: 1, healthMultiplier: 1, objectPool: null })), waves.length >= 100));
}

function renderWaves() {
  waveRows(panel('Opening waves', 'These run once in list order.'), config.waves, 'Wave', 0);
  const box = panel('Endless rotation', 'Templates repeat in list order. Each full cycle adds to nonzero enemy counts. Counts cap at 50 per type and health at 20×.');
  const scaling = node('div', undefined, 'row');
  scaling.append(
    number('Enemies added per type per cycle', config.endless, 'enemiesPerCycle', 0, 1, 10),
    number('Health multiplier added per cycle', config.endless, 'healthPerCycle', 0, 'any', 5),
  );
  box.append(scaling);
  waveRows(box, config.endless.templates, 'Template', 1);
}

function renderXp() {
  const rewards = panel('XP rewards', 'XP starts at zero each run. The MG is available from the start.');
  const row = node('div', undefined, 'row');
  row.append(number('Per UFO kill', config.xp, 'ufo'), number('Per alien kill', config.xp, 'alien'),
    number('Per wave clear', config.xp, 'waveClear'));
  rewards.append(row);
  const box = panel('Weapon unlocks', 'Weapons become available as soon as you reach their XP threshold.');
  const options = Object.entries(progression.weapons);
  config.unlocks.forEach((unlock, index) => {
    const row = node('div', undefined, 'row');
    const choices = options.filter(([id]) => id === unlock.weapon || !config.unlocks.some(other => other.weapon === id));
    row.append(field('Weapon', unlock, 'weapon', choices, render), number('Total XP', unlock, 'xp'),
      button('Remove', () => mutate(() => config.unlocks.splice(index, 1))));
    box.append(row);
  });
  const available = options.find(([id]) => !config.unlocks.some(unlock => unlock.weapon === id));
  box.append(button('Add unlock', () => mutate(() => config.unlocks.push({ weapon: available[0], xp: 100 })), !available));
}

function renderPools() {
  const overview = panel('Object pools', 'Assign a pool to any opening wave or endless template. Draws happen when that wave begins. Cooldown counts the waves that must pass before an object can appear again.');
  overview.append(button('Add pool', () => mutate(() => {
    let suffix = 1;
    while (config.objectPools.some(pool => pool.id === 'pool-' + suffix)) suffix++;
    config.objectPools.push({ id: 'pool-' + suffix, mode: 'weighted', draws: 1,
      entries: [{ object: 'health', weight: 1, firstWave: 1, cooldown: 0 }] });
  }), config.objectPools.length >= 50));
  const waves = [...config.waves, ...config.endless.templates];
  const options = Object.entries(progression.objects);
  config.objectPools.forEach((pool, index) => {
    const box = panel(pool.id || 'New pool');
    const settings = node('div', undefined, 'row');
    settings.append(
      field('Pool ID', pool, 'id', { type: 'text', maxLength: 40 }, previous => {
        if (!/^[a-z0-9][a-z0-9-]{0,39}$/.test(pool.id) ||
            config.objectPools.some(other => other !== pool && other.id === pool.id)) {
          pool.id = previous;
          render();
          message('Use a unique pool ID with lowercase letters, digits or hyphens, starting with a letter or digit.', true);
          return;
        }
        for (const wave of waves) if (wave.objectPool === previous) wave.objectPool = pool.id;
        render();
      }),
      field('Rotation', pool, 'mode', [['weighted', 'Weighted random'], ['shuffle', 'Shuffle without replacement']], render),
      number('Draws per wave', pool, 'draws', 1, 1, 10),
      button('Remove pool', () => mutate(() => {
        for (const wave of waves) if (wave.objectPool === pool.id) wave.objectPool = null;
        config.objectPools.splice(index, 1);
      }), waves.some(wave => wave.objectPool === pool.id)),
    );
    box.append(settings);
    if (waves.some(wave => wave.objectPool === pool.id)) box.append(node('p', 'Clear this pool from its waves before removing it.'));
    pool.entries.forEach((entry, entryIndex) => {
      const row = node('div', undefined, 'row');
      const choices = options.filter(([id]) => id === entry.object || !pool.entries.some(other => other.object === id));
      row.append(field('Object', entry, 'object', choices, render));
      if (pool.mode === 'weighted') row.append(number('Weight', entry, 'weight', 1, 1, 1000));
      row.append(number('First wave', entry, 'firstWave', 1), number('Cooldown', entry, 'cooldown'),
        button('Remove', () => mutate(() => pool.entries.splice(entryIndex, 1)), pool.entries.length <= 1));
      box.append(row);
    });
    const available = options.find(([id]) => !pool.entries.some(entry => entry.object === id));
    box.append(button('Add object', () => mutate(() =>
      pool.entries.push({ object: available[0], weight: 1, firstWave: 1, cooldown: 0 })), !available));
  });
}

function gameUrl(wave) {
  return '/game?' + new URLSearchParams({ seed, wave });
}

function renderPreview() {
  const box = panel('Next 20 waves', 'Projected XP assumes every enemy is defeated and each wave is cleared. Playtesting from a later wave starts with the XP from earlier clears.');
  const controls = node('form', undefined, 'actions');
  const input = node('input');
  Object.assign(input, { type: 'number', min: 0, max: 4294967295, required: true, value: seed });
  const label = node('label', 'Rotation seed');
  label.append(input);
  const submit = node('button', 'Refresh preview');
  controls.append(label, submit);
  controls.onsubmit = event => {
    event.preventDefault();
    seed = input.valueAsNumber;
    render();
  };
  box.append(controls);
  try {
    progression.validate(config);
  } catch (error) {
    box.append(node('p', error.message + '.'));
    return;
  }
  const run = progression.createRun(config, seed);
  const scroll = node('div', undefined, 'scroll');
  const table = node('table');
  const headings = table.createTHead().insertRow();
  for (const title of ['Wave', 'UFOs', 'Aliens', 'Health', 'Object draws', 'Clear XP total', 'New unlocks', 'Playtest']) {
    const heading = node('th', title);
    heading.scope = 'col';
    headings.append(heading);
  }
  const body = table.createTBody();
  let xp = 0;
  for (let wave = 1; wave <= 20; wave++) {
    const spec = run.step(wave);
    const before = xp;
    xp += progression.clearXp(config, spec);
    const unlocks = config.unlocks.filter(unlock => unlock.xp <= xp && (wave === 1 || unlock.xp > before));
    const row = body.insertRow();
    for (const value of [wave, spec.ufos, spec.aliens, +spec.healthMultiplier.toFixed(2) + '×',
      spec.objects.map(id => progression.objects[id]).join(', ') || '—', xp,
      unlocks.map(unlock => progression.weapons[unlock.weapon]).join(', ') || '—']) {
      row.insertCell().textContent = value;
    }
    const action = row.insertCell();
    if (dirty) {
      action.textContent = 'Save first';
    } else {
      const link = node('a', 'Play wave ' + wave);
      link.href = gameUrl(wave);
      link.target = '_blank';
      link.rel = 'noopener';
      action.append(link);
    }
  }
  scroll.append(table);
  box.append(scroll);
}

function render() {
  nav.replaceChildren(...sections.map(name => {
    const tab = button(name, () => { section = name; render(); });
    tab.setAttribute('aria-pressed', section === name);
    return tab;
  }));
  content.replaceChildren();
  if (!config) return;
  const views = [renderWaves, renderXp, renderPools, renderPreview];
  views[sections.indexOf(section)]();
}

async function request(options) {
  const response = await fetch('/api/progression', options);
  const result = await response.json();
  if (!response.ok) throw new Error(result.error);
  return result;
}

save.onclick = async () => {
  try {
    progression.validate(config);
    saving = true;
    refreshActions();
    save.closest('main').querySelectorAll('#content input, #content select, #content button, nav button')
      .forEach(element => { element.disabled = true; });
    ({ config, revision } = await request({
      method: 'PUT',
      headers: { 'Content-Type': 'application/json', 'If-Match': '"' + revision + '"' },
      body: JSON.stringify(config),
    }));
    dirty = false;
    message('Saved to survival-progression.json.');
  } catch (error) {
    message(error.message, true);
  } finally {
    saving = false;
    refreshActions();
    render();
  }
};
play.onclick = () => window.open(gameUrl(1), '_blank', 'noopener');
window.addEventListener('beforeunload', event => {
  if (dirty) {
    event.preventDefault();
    event.returnValue = '';
  }
});

request().then(result => {
  ({ config, revision } = result);
  refreshActions();
  message('Ready to edit.');
  render();
}).catch(error => message(error.message, true));
