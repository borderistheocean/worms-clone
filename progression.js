const progression = (() => {
  const weapons = {
    bazooka: 'Bazooka', builder: 'Builder', dualmg: 'Dual MG', laser: 'Laser',
    triplemg: 'Triple MG', quadmg: 'Quad MG', bluelaser: 'Blue laser', blade: 'Blade',
  };
  const objects = { health: 'Health crate', 'physics-ball': 'Physics ball' };
  const maxEnemies = 50;
  const maxHealth = 20;

  function validate(config) {
    function requireValue(condition, message) {
      if (!condition) throw new Error(message);
    }
    function integer(value, min, max, label) {
      requireValue(Number.isInteger(value) && value >= min && value <= max, label + ' must be an integer from ' + min + ' to ' + max);
    }
    function decimal(value, min, max, label) {
      requireValue(Number.isFinite(value) && value >= min && value <= max, label + ' must be from ' + min + ' to ' + max);
    }
    function list(value, min, max, label) {
      requireValue(Array.isArray(value) && value.length >= min && value.length <= max, label + ' must have ' + min + ' to ' + max + ' rows');
    }
    requireValue(config?.schemaVersion === 1, 'Expected schema version 1');
    list(config.objectPools, 0, 50, 'Object pools');
    const pools = new Set();
    for (const pool of config.objectPools) {
      requireValue(typeof pool?.id === 'string' && /^[a-z0-9][a-z0-9-]{0,39}$/.test(pool.id), 'Pool IDs need 1–40 lowercase letters, digits or hyphens, starting with a letter or digit');
      requireValue(!pools.has(pool.id), 'Duplicate pool ID: ' + pool.id);
      pools.add(pool.id);
      requireValue(['shuffle', 'weighted'].includes(pool.mode), 'Invalid rotation mode for ' + pool.id);
      integer(pool.draws, 1, 10, pool.id + ' draws');
      list(pool.entries, 1, Object.keys(objects).length, pool.id + ' entries');
      const seen = new Set();
      for (const entry of pool.entries) {
        requireValue(entry && Object.hasOwn(objects, entry.object) && !seen.has(entry.object), pool.id + ' needs valid, unique objects');
        seen.add(entry.object);
        integer(entry.weight, 1, 1000, pool.id + ' weight');
        integer(entry.firstWave, 1, 10000, pool.id + ' first wave');
        integer(entry.cooldown, 0, 10000, pool.id + ' cooldown');
      }
    }
    function waves(rows, min, label) {
      list(rows, min, 100, label);
      rows.forEach((wave, index) => {
        const name = label + ' ' + (index + 1);
        integer(wave?.ufos, 0, maxEnemies, name + ' UFO count');
        integer(wave.aliens, 0, maxEnemies, name + ' alien count');
        requireValue(wave.ufos + wave.aliens > 0, name + ' needs at least one enemy');
        decimal(wave.healthMultiplier, 0.1, maxHealth, name + ' health multiplier');
        requireValue(wave.objectPool === null || pools.has(wave.objectPool), name + ' references an unknown pool');
      });
    }
    waves(config.waves, 0, 'Opening wave');
    waves(config.endless?.templates, 1, 'Endless template');
    integer(config.endless.enemiesPerCycle, 0, 10, 'Enemies added per cycle');
    decimal(config.endless.healthPerCycle, 0, 5, 'Health added per cycle');
    for (const key of ['ufo', 'alien', 'waveClear']) integer(config.xp?.[key], 0, 100000, key + ' XP');
    list(config.unlocks, 0, Object.keys(weapons).length, 'Unlocks');
    const seen = new Set();
    for (const unlock of config.unlocks) {
      requireValue(unlock && Object.hasOwn(weapons, unlock.weapon) && !seen.has(unlock.weapon), 'Unlocks need valid, unique weapons');
      seen.add(unlock.weapon);
      integer(unlock.xp, 0, 1000000000, unlock.weapon + ' XP threshold');
    }
  }

  function waveAt(config, number) {
    if (number <= config.waves.length) return config.waves[number - 1];
    const { templates, enemiesPerCycle, healthPerCycle } = config.endless;
    const offset = number - config.waves.length - 1;
    const cycle = Math.floor(offset / templates.length);
    const template = templates[offset % templates.length];
    const expand = count => count ? Math.min(maxEnemies, count + cycle * enemiesPerCycle) : 0;
    return {
      ...template,
      ufos: expand(template.ufos),
      aliens: expand(template.aliens),
      healthMultiplier: Math.min(maxHealth, template.healthMultiplier + cycle * healthPerCycle),
    };
  }

  function createRun(config, seed) {
    let state = seed >>> 0;
    const rotations = new Map();
    function random() {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 4294967296;
    }
    function objectsFor(number, poolId) {
      const pool = config.objectPools.find(candidate => candidate.id === poolId);
      if (!pool) return [];
      if (!rotations.has(poolId)) rotations.set(poolId, { last: new Map(), used: new Set() });
      const { last, used } = rotations.get(poolId);
      const draws = [];
      for (let slot = 0; slot < pool.draws; slot++) {
        const eligible = pool.entries.filter(entry =>
          number >= entry.firstWave && number - (last.get(entry.object) ?? -Infinity) > entry.cooldown);
        if (!eligible.length) break;
        let chosen;
        if (pool.mode === 'shuffle') {
          let remaining = eligible.filter(entry => !used.has(entry.object));
          if (!remaining.length) {
            used.clear();
            remaining = eligible;
          }
          chosen = remaining[Math.floor(random() * remaining.length)];
          used.add(chosen.object);
        } else {
          let roll = random() * eligible.reduce((sum, entry) => sum + entry.weight, 0);
          chosen = eligible.find(entry => (roll -= entry.weight) < 0);
        }
        last.set(chosen.object, number);
        draws.push(chosen.object);
      }
      return draws;
    }
    function step(number) {
      const wave = waveAt(config, number);
      return { ...wave, objects: objectsFor(number, wave.objectPool) };
    }
    return { step };
  }

  function clearXp(config, wave) {
    return wave.ufos * config.xp.ufo + wave.aliens * config.xp.alien + config.xp.waveClear;
  }

  return { weapons, objects, validate, createRun, clearXp };
})();
if (typeof module !== 'undefined') module.exports = progression;
