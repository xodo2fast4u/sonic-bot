import { mkdirSync } from 'fs';
import { dirname, resolve } from 'path';
import { jid } from '../utils/utils.js';
import logger from '../utils/logger.js';
import {
  generateRandomStartingStats,
  getXpRequiredForNextLevel,
  resolveCharacterWithGodmode,
  applyClassGrowth,
} from '../services/rpg-service.js';
import { getEnvironmentProfile } from '../config/config-manager.js';
import { openDatabase } from './open-database.js';

const configuredDbPath = getEnvironmentProfile().dbPath;
const DB_PATH =
  configuredDbPath === ':memory:' ? configuredDbPath : resolve(process.cwd(), configuredDbPath);

if (DB_PATH !== ':memory:') mkdirSync(dirname(DB_PATH), { recursive: true });

export const databasePath = DB_PATH;

const db = openDatabase(DB_PATH);
db.pragma('journal_mode = WAL');

/**
 * @typedef {{
 *   id: string,
 *   balance: number,
 *   bank: number,
 *   total_earned: number,
 *   display_name: string|null,
 *   created_at: number
 * }} UserDatabaseRow
 * @typedef {{ item_name: string, quantity: number }} InventoryDatabaseRow
 * @typedef {{from_id:string|null,to_id:string|null,amount:number,type:string,timestamp:number}} TransactionDatabaseRow
 * @typedef {{total_users:number,total_cash:number|null,total_bank:number|null,total_wealth:number|null}} EconomyStatsRow
 * @typedef {{
 *   user_id: string,
 *   name: string|null,
 *   level: number,
 *   xp: number,
 *   hp: number,
 *   max_hp: number,
 *   attack: number,
 *   defense: number,
 *   magical_power_name: string,
 *   magical_power: number,
 *   equipped_item: string|null,
 *   equipped_armour: string|null,
 *   equipped_accessory: string|null,
 *   character_class: string|null,
 *   level_up_messages: number,
 *   battles_won: number,
 *   battles_lost: number,
 *   monsters_defeated: number
 * }} CharacterDatabaseRow
 */

/**
 * @param {CharacterDatabaseRow} character
 */
function toServiceCharacter(character) {
  return {
    ...character,
    character_class: character.character_class ?? undefined,
    equipped_item: character.equipped_item ?? undefined,
    equipped_armour: character.equipped_armour ?? undefined,
    equipped_accessory: character.equipped_accessory ?? undefined,
  };
}

/**
 * Initialize tables
 * Note: We store just the number part (without @s.whatsapp.net or @lid)
 * This ensures consistency regardless of LID/PN format changes
 */
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    balance INTEGER NOT NULL DEFAULT 0 CHECK (balance >= 0),
    bank INTEGER NOT NULL DEFAULT 0 CHECK (bank >= 0),
    total_earned INTEGER DEFAULT 0,
    display_name TEXT,
    created_at INTEGER DEFAULT (strftime('%s', 'now'))
  );
  
  CREATE TABLE IF NOT EXISTS inventory (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id TEXT NOT NULL,
    item_name TEXT NOT NULL,
    quantity INTEGER DEFAULT 1,
    FOREIGN KEY (user_id) REFERENCES users(id),
    UNIQUE(user_id, item_name)
  );
  
  CREATE TABLE IF NOT EXISTS transactions (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    from_id TEXT,
    to_id TEXT,
    amount INTEGER NOT NULL,
    type TEXT NOT NULL,
    timestamp INTEGER DEFAULT (strftime('%s', 'now'))
  );

  CREATE TABLE IF NOT EXISTS characters (
    user_id TEXT PRIMARY KEY,
    name TEXT,
    level INTEGER DEFAULT 1,
    xp INTEGER DEFAULT 0,
    hp INTEGER DEFAULT 100,
    max_hp INTEGER DEFAULT 100,
    attack INTEGER NOT NULL,
    defense INTEGER NOT NULL,
    magical_power_name TEXT NOT NULL,
    magical_power INTEGER NOT NULL,
    equipped_item TEXT DEFAULT NULL,
    equipped_armour TEXT DEFAULT NULL,
    level_up_messages INTEGER DEFAULT 1,
    battles_won INTEGER DEFAULT 0,
    battles_lost INTEGER DEFAULT 0,
    last_trained INTEGER DEFAULT 0,
    last_daily INTEGER DEFAULT 0,
    last_weekly INTEGER DEFAULT 0,
    last_monthly INTEGER DEFAULT 0,
    last_yearly INTEGER DEFAULT 0,
    created_at INTEGER DEFAULT (strftime('%s', 'now')),
    FOREIGN KEY (user_id) REFERENCES users(id)
  );
  
  CREATE INDEX IF NOT EXISTS idx_transactions_user ON transactions(from_id, to_id);
  CREATE INDEX IF NOT EXISTS idx_inventory_user ON inventory(user_id);
  CREATE INDEX IF NOT EXISTS idx_characters_level ON characters(level DESC, xp DESC);

  CREATE TABLE IF NOT EXISTS bot_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at INTEGER DEFAULT (strftime('%s', 'now'))
  );

  CREATE TABLE IF NOT EXISTS group_mode_settings (
    group_jid TEXT PRIMARY KEY,
    admin_only INTEGER DEFAULT 0,
    updated_at INTEGER DEFAULT (strftime('%s', 'now'))
  );
`);

try {
  db.exec(`ALTER TABLE characters ADD COLUMN equipped_armour TEXT DEFAULT NULL`);
} catch (e) {
  void e;
}

try {
  db.exec(`ALTER TABLE characters ADD COLUMN equipped_accessory TEXT DEFAULT NULL`);
} catch (e) {
  void e;
}

try {
  db.exec(`ALTER TABLE characters ADD COLUMN character_class TEXT DEFAULT NULL`);
} catch (e) {
  void e;
}

try {
  db.exec(`ALTER TABLE characters ADD COLUMN monsters_defeated INTEGER DEFAULT 0`);
} catch (e) {
  void e;
}

try {
  db.exec(`ALTER TABLE users ADD COLUMN display_name TEXT`);
} catch (e) {
  void e;
}

db.exec(`
  INSERT OR IGNORE INTO bot_settings (key, value) VALUES ('operating_mode', 'public');
`);

db.exec(`
  UPDATE users
  SET balance = MAX(COALESCE(balance, 0), 0),
      bank = MAX(COALESCE(bank, 0), 0)
  WHERE balance < 0 OR bank < 0 OR balance IS NULL OR bank IS NULL;

  CREATE TRIGGER IF NOT EXISTS users_nonnegative_wallet_insert
  BEFORE INSERT ON users
  WHEN NEW.balance < 0 OR NEW.bank < 0
  BEGIN
    SELECT RAISE(ABORT, 'Wallet balances cannot be negative');
  END;

  CREATE TRIGGER IF NOT EXISTS users_nonnegative_wallet_update
  BEFORE UPDATE OF balance, bank ON users
  WHEN NEW.balance < 0 OR NEW.bank < 0
  BEGIN
    SELECT RAISE(ABORT, 'Wallet balances cannot be negative');
  END;
`);

const statements = {
  getUser: db.prepare(`SELECT * FROM users WHERE id = ?`),

  createUser: db.prepare(`INSERT OR IGNORE INTO users (id) VALUES (?)`),

  updateBalance: db.prepare(
    `UPDATE users SET balance = MAX(0, balance + ?), total_earned = total_earned + MAX(0, ?) WHERE id = ?`,
  ),

  updateDisplayName: db.prepare(`UPDATE users SET display_name = ? WHERE id = ?`),

  setBalance: db.prepare(`UPDATE users SET balance = ? WHERE id = ?`),

  setBank: db.prepare(`UPDATE users SET bank = ? WHERE id = ?`),

  resetWalletsExcept: db.prepare(`UPDATE users SET balance = 0, bank = 0 WHERE id != ?`),

  getLeaderboard: db.prepare(
    `SELECT id, balance, bank, total_earned, display_name FROM users ORDER BY (balance + bank) DESC LIMIT ?`,
  ),

  getTransactions: db.prepare(
    `SELECT from_id, to_id, amount, type, timestamp
     FROM transactions
     WHERE from_id = ? OR to_id = ?
     ORDER BY timestamp DESC, id DESC
     LIMIT ?`,
  ),

  logTransaction: db.prepare(
    `INSERT INTO transactions (from_id, to_id, amount, type) VALUES (?, ?, ?, ?)`,
  ),

  getInventory: db.prepare(`SELECT item_name, quantity FROM inventory WHERE user_id = ?`),

  addItem: db.prepare(
    `INSERT INTO inventory (user_id, item_name, quantity) VALUES (?, ?, ?) ON CONFLICT(user_id, item_name) DO UPDATE SET quantity = quantity + excluded.quantity`,
  ),

  removeItem: db.prepare(
    `UPDATE inventory SET quantity = quantity - ? WHERE user_id = ? AND item_name = ?`,
  ),
  deleteEmptyItems: db.prepare(`DELETE FROM inventory WHERE quantity <= 0`),

  transferDebit: db.prepare(`UPDATE users SET balance = balance - ? WHERE id = ? AND balance >= ?`),
  depositFunds: db.prepare(
    `UPDATE users SET balance = balance - ?, bank = bank + ? WHERE id = ? AND balance >= ?`,
  ),
  withdrawFunds: db.prepare(
    `UPDATE users SET balance = balance + ?, bank = bank - ? WHERE id = ? AND bank >= ?`,
  ),

  getCharacter: db.prepare(`SELECT * FROM characters WHERE user_id = ?`),

  createCharacter: db.prepare(`
    INSERT OR IGNORE INTO characters (
      user_id, name, level, xp, hp, max_hp, attack, defense, magical_power_name, magical_power
    ) VALUES (?, ?, 1, 0, 100, 100, ?, ?, ?, ?)
  `),

  updateCharacterName: db.prepare(`UPDATE characters SET name = ? WHERE user_id = ?`),

  updateCharacterStats: db.prepare(`
    UPDATE characters 
    SET level = ?, xp = ?, hp = ?, max_hp = ?, attack = ?, defense = ?, magical_power = ? 
    WHERE user_id = ?
  `),

  trainStat: db.prepare(`
    UPDATE characters 
    SET attack = attack + ?, defense = defense + ?, magical_power = magical_power + ?, last_trained = ?
    WHERE user_id = ?
  `),

  setEquippedItem: db.prepare(`UPDATE characters SET equipped_item = ? WHERE user_id = ?`),

  setEquippedArmour: db.prepare(`UPDATE characters SET equipped_armour = ? WHERE user_id = ?`),

  setEquippedAccessory: db.prepare(
    `UPDATE characters SET equipped_accessory = ? WHERE user_id = ?`,
  ),

  setCharacterClass: db.prepare(`UPDATE characters SET character_class = ? WHERE user_id = ?`),

  recordMonsterDefeat: db.prepare(
    `UPDATE characters SET monsters_defeated = COALESCE(monsters_defeated, 0) + 1 WHERE user_id = ?`,
  ),

  toggleLevelUp: db.prepare(`
    UPDATE characters SET level_up_messages = CASE WHEN level_up_messages = 1 THEN 0 ELSE 1 END WHERE user_id = ?
  `),

  getCombatLeaderboard: db.prepare(`
    SELECT * FROM characters ORDER BY level DESC, xp DESC LIMIT ?
  `),

  recordWin: db.prepare(`UPDATE characters SET battles_won = battles_won + 1 WHERE user_id = ?`),
  recordLoss: db.prepare(`UPDATE characters SET battles_lost = battles_lost + 1 WHERE user_id = ?`),

  updatePeriodicReward: db.prepare(`
    UPDATE characters SET 
      last_daily = CASE WHEN ? = 'daily' THEN ? ELSE last_daily END,
      last_weekly = CASE WHEN ? = 'weekly' THEN ? ELSE last_weekly END,
      last_monthly = CASE WHEN ? = 'monthly' THEN ? ELSE last_monthly END,
      last_yearly = CASE WHEN ? = 'yearly' THEN ? ELSE last_yearly END
    WHERE user_id = ?
  `),

  getBotSetting: db.prepare(`SELECT value FROM bot_settings WHERE key = ?`),
  setBotSetting: db.prepare(`
    INSERT INTO bot_settings (key, value, updated_at)
    VALUES (?, ?, strftime('%s', 'now'))
    ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
  `),
  getAdminOnlyGroups: db.prepare(`SELECT group_jid FROM group_mode_settings WHERE admin_only = 1`),
  setGroupAdminOnly: db.prepare(`
    INSERT INTO group_mode_settings (group_jid, admin_only, updated_at)
    VALUES (?, ?, strftime('%s', 'now'))
    ON CONFLICT(group_jid) DO UPDATE SET admin_only = excluded.admin_only, updated_at = excluded.updated_at
  `),
  clearAdminOnlyGroups: db.prepare(`DELETE FROM group_mode_settings WHERE admin_only = 1`),
  deleteGroupModeSetting: db.prepare(`DELETE FROM group_mode_settings WHERE group_jid = ?`),
};

export const getUser = (/** @type {string} */ userId) => {
  const id = jid.fromUser(userId);
  if (!id) return null;

  statements.createUser.run(id);
  const user = /** @type {UserDatabaseRow|undefined} */ (statements.getUser.get(id));

  if (!user) return null;

  return {
    id: user.id,
    balance: user.balance,
    bank: user.bank,
    totalEarned: user.total_earned,
    displayName: user.display_name,
    createdAt: user.created_at,
  };
};

export const updateDisplayName = (/** @type {string} */ userId, displayName = '') => {
  const id = jid.fromUser(userId);
  const name = displayName.trim();
  if (!id || !name) return false;

  return statements.updateDisplayName.run(name, id).changes > 0;
};

export const addCoins = (/** @type {string} */ userId, /** @type {number} */ amount) => {
  const id = jid.fromUser(userId);
  if (!id || !Number.isSafeInteger(amount)) return null;

  statements.createUser.run(id);
  statements.updateBalance.run(amount, amount, id);

  if (amount !== 0) {
    statements.logTransaction.run(null, id, Math.abs(amount), amount > 0 ? 'earn' : 'lose');
  }

  const updated = getUser(userId);
  if (!updated) return null;

  return updated.balance;
};

export const removeCoins = (/** @type {string} */ userId, /** @type {number} */ amount) => {
  const id = jid.fromUser(userId);
  if (!id || !Number.isSafeInteger(amount)) return false;
  const user = getUser(id);

  if (!user || user.balance < amount) return false;

  statements.updateBalance.run(-amount, 0, id);
  statements.logTransaction.run(id, null, amount, 'spend');

  const updated = getUser(id);
  if (!updated) return false;

  return updated.balance;
};

export const setBalance = (/** @type {string} */ userId, /** @type {number} */ amount) => {
  const id = jid.fromUser(userId);
  if (!id || !Number.isSafeInteger(amount) || amount < 0) return null;
  statements.createUser.run(id);
  statements.setBalance.run(amount, id);
  return amount;
};

export const setBank = (/** @type {string} */ userId, /** @type {number} */ amount) => {
  const id = jid.fromUser(userId);
  if (!id || !Number.isSafeInteger(amount) || amount < 0) return null;

  statements.createUser.run(id);
  statements.setBank.run(amount, id);
  return amount;
};

export const resetWalletsExcept = (/** @type {string} */ preservedUserId) => {
  const id = jid.fromUser(preservedUserId);
  if (!id) return 0;

  return statements.resetWalletsExcept.run(id).changes;
};

export const applyRobberyProtectionPenalty = (
  /** @type {string} */ robberId,
  /** @type {string} */ targetId,
  /** @type {number} */ amount,
) => {
  const robber = jid.fromUser(robberId);
  const target = jid.fromUser(targetId);
  if (!robber || !target || robber === target || !Number.isSafeInteger(amount) || amount <= 0) {
    return null;
  }

  statements.createUser.run(robber);
  statements.createUser.run(target);

  const penalty = db.transaction(() => {
    const robberUser = /** @type {UserDatabaseRow|undefined} */ (statements.getUser.get(robber));
    const paid = Math.min(robberUser?.balance ?? 0, amount);
    const funded = amount - paid;

    if (paid > 0) {
      statements.updateBalance.run(-paid, 0, robber);
      statements.logTransaction.run(robber, target, paid, 'robbery_protection');
    }

    statements.updateBalance.run(amount, 0, target);
    if (funded > 0) {
      statements.logTransaction.run(null, target, funded, 'robbery_compensation');
    }

    return { amount, paid, funded };
  });

  return penalty();
};

export const transferCoins = (
  /** @type {string} */ fromId,
  /** @type {string} */ toId,
  /** @type {number} */ amount,
) => {
  const from = jid.fromUser(fromId);
  const to = jid.fromUser(toId);
  if (!from || !to || !Number.isSafeInteger(amount) || amount <= 0) {
    return { success: false, reason: 'invalid_amount_or_user' };
  }

  const fromUser = getUser(from);
  if (!fromUser || fromUser.balance < amount) {
    return { success: false, reason: 'insufficient' };
  }

  const transfer = db.transaction(() => {
    const debit = statements.transferDebit.run(amount, from, amount);
    if (debit.changes === 0) return false;

    statements.createUser.run(to);
    statements.updateBalance.run(amount, 0, to);
    statements.logTransaction.run(from, to, amount, 'transfer');
    return true;
  });

  if (!transfer()) return { success: false, reason: 'insufficient' };

  const fromUpdated = getUser(from);
  const toUpdated = getUser(to);

  if (!fromUpdated || !toUpdated) {
    return { success: false, reason: 'user_not_found' };
  }

  return {
    success: true,
    fromBalance: fromUpdated.balance,
    toBalance: toUpdated.balance,
  };
};

export const getLeaderboard = (/** @type {number} */ limit = 10) => {
  const users = /** @type {Array<Omit<UserDatabaseRow, 'created_at'>>} */ (
    statements.getLeaderboard.all(limit)
  );
  return users.map((user) => ({
    id: user.id,
    balance: user.balance,
    bank: user.bank,
    totalEarned: user.total_earned,
    displayName: user.display_name,
  }));
};

export const getTransactions = (/** @type {string} */ userId, /** @type {number} */ limit = 10) => {
  const id = jid.fromUser(userId);
  if (!id) return [];

  return /** @type {TransactionDatabaseRow[]} */ (statements.getTransactions.all(id, id, limit));
};

export const getInventory = (/** @type {string} */ userId) => {
  const id = jid.fromUser(userId);
  return /** @type {InventoryDatabaseRow[]} */ (statements.getInventory.all(id));
};

export const addItem = (
  /** @type {string} */ userId,
  /** @type {string} */ itemName,
  /** @type {number} */ quantity = 1,
) => {
  const id = jid.fromUser(userId);
  statements.createUser.run(id);
  statements.addItem.run(id, itemName, quantity);
};

/*
 * Empty items are deleted separately after removal to maintain referential
 * integrity and avoid constraint violations during the quantity update.
 */
export const removeItem = (
  /** @type {string} */ userId,
  /** @type {string} */ itemName,
  /** @type {number} */ quantity = 1,
) => {
  const id = jid.fromUser(userId);
  statements.removeItem.run(quantity, id, itemName);
  statements.deleteEmptyItems.run();
};

export const hasItem = (
  /** @type {string} */ userId,
  /** @type {string} */ itemName,
  /** @type {number} */ quantity = 1,
) => {
  const id = jid.fromUser(userId);
  const inventory = getInventory(id);
  const item = inventory.find(
    (/** @type {{ item_name: string, quantity: number }} */ i) => i.item_name === itemName,
  );
  return item && item.quantity >= quantity;
};

export const deposit = (/** @type {string} */ userId, /** @type {number} */ amount) => {
  const id = jid.fromUser(userId);
  if (!id || !Number.isSafeInteger(amount) || amount < 0) {
    return { success: false, reason: 'invalid_amount_or_user' };
  }
  const user = getUser(id);

  if (!user || user.balance < amount) return { success: false, reason: 'insufficient' };

  const result = statements.depositFunds.run(amount, amount, id, amount);
  if (result.changes === 0) return { success: false, reason: 'insufficient' };
  statements.logTransaction.run(id, null, amount, 'deposit');

  const updated = getUser(id);
  if (!updated) return { success: false, reason: 'user_not_found' };

  return { success: true, balance: updated.balance, bank: updated.bank };
};

export const withdraw = (/** @type {string} */ userId, /** @type {number} */ amount) => {
  const id = jid.fromUser(userId);
  if (!id || !Number.isSafeInteger(amount) || amount < 0) {
    return { success: false, reason: 'invalid_amount_or_user' };
  }
  const user = getUser(id);

  if (!user || user.bank < amount) return { success: false, reason: 'insufficient' };

  const result = statements.withdrawFunds.run(amount, amount, id, amount);
  if (result.changes === 0) return { success: false, reason: 'insufficient' };
  statements.logTransaction.run(null, id, amount, 'withdraw');

  const updated = getUser(id);
  if (!updated) return { success: false, reason: 'user_not_found' };

  return { success: true, balance: updated.balance, bank: updated.bank };
};

export const getEconomyStats = () => {
  const stats = /** @type {EconomyStatsRow|undefined} */ (
    db
      .prepare(
        `
    SELECT 
      COUNT(*) as total_users,
      SUM(balance) as total_cash,
      SUM(bank) as total_bank,
      SUM(balance + bank) as total_wealth
    FROM users
  `,
      )
      .get()
  );
  if (!stats) {
    throw new Error('Economy statistics query returned no result');
  }
  return stats;
};

export const getCharacter = (
  /** @type {string} */ userId,
  /** @type {string|null|undefined} */ pushName = '',
) => {
  const id = jid.fromUser(userId);
  if (!id) return null;

  statements.createUser.run(id);

  let character = /** @type {CharacterDatabaseRow|undefined} */ (statements.getCharacter.get(id));

  if (!character) {
    const randomStats = generateRandomStartingStats();
    const displayName = pushName?.trim() || id;
    statements.createCharacter.run(
      id,
      displayName,
      randomStats.attack,
      randomStats.defense,
      randomStats.magical_power_name,
      randomStats.magical_power,
    );
    character = /** @type {CharacterDatabaseRow|undefined} */ (statements.getCharacter.get(id));
    if (!character) {
      throw new Error(`Character row missing after creation for user ${id}`);
    }
  } else if (pushName && pushName.trim() && character.name !== pushName.trim()) {
    statements.updateCharacterName.run(pushName.trim(), id);
    character.name = pushName.trim();
  }

  return resolveCharacterWithGodmode(toServiceCharacter(character), id);
};

export const awardCommandXp = (
  /** @type {string} */ userId,
  /** @type {number} */ xpAmount,
  /** @type {string|null|undefined} */ pushName = '',
) => {
  const id = jid.fromUser(userId);
  if (!id) return null;

  const resolved = getCharacter(id, pushName);
  if (!resolved) return null;

  if (resolved.isGod) {
    return {
      leveledUp: false,
      oldLevel: '∞',
      newLevel: '∞',
      levelsGained: 0,
      shouldNotify: false,
      character: resolved,
    };
  }

  const dbChar = /** @type {CharacterDatabaseRow|undefined} */ (statements.getCharacter.get(id));
  if (!dbChar) return null;

  let xp = dbChar.xp + xpAmount;
  let level = dbChar.level;
  let maxHp = dbChar.max_hp;
  let hp = dbChar.hp;
  let attack = dbChar.attack;
  let defense = dbChar.defense;
  let magicalPower = dbChar.magical_power;

  let leveledUp = false;
  let levelsGained = 0;
  const oldLevel = level;

  let required = getXpRequiredForNextLevel(level);
  while (xp >= required) {
    xp -= required;
    level += 1;
    levelsGained += 1;
    const baseGains = {
      atkGain: Math.floor(Math.random() * 4) + 2,
      defGain: Math.floor(Math.random() * 4) + 2,
      magGain: Math.floor(Math.random() * 4) + 2,
    };
    const classGrowth = applyClassGrowth(dbChar.character_class, baseGains);
    maxHp += 20 + (classGrowth.hpBonus || 0);
    hp = maxHp;
    attack += classGrowth.atkGain;
    defense += classGrowth.defGain;
    magicalPower += classGrowth.magGain;
    required = getXpRequiredForNextLevel(level);
    leveledUp = true;
  }

  statements.updateCharacterStats.run(level, xp, hp, maxHp, attack, defense, magicalPower, id);

  const updatedResolved = getCharacter(id, pushName);

  return {
    leveledUp,
    oldLevel,
    newLevel: level,
    levelsGained,
    shouldNotify: leveledUp && dbChar.level_up_messages === 1,
    character: updatedResolved,
  };
};

export const trainCharacterStat = (
  /** @type {string} */ userId,
  /** @type {'attack'|'defense'|'magical_power'} */ stat,
  /** @type {number} */ gain,
) => {
  const id = jid.fromUser(userId);
  if (!id) return null;

  getCharacter(id);

  const atkGain = stat === 'attack' ? gain : 0;
  const defGain = stat === 'defense' ? gain : 0;
  const magGain = stat === 'magical_power' ? gain : 0;

  statements.trainStat.run(atkGain, defGain, magGain, Date.now(), id);
  return getCharacter(id);
};

export const setEquippedItem = (
  /** @type {string} */ userId,
  /** @type {string|null} */ itemId,
) => {
  const id = jid.fromUser(userId);
  if (!id) return null;

  getCharacter(id);
  statements.setEquippedItem.run(itemId, id);
  return getCharacter(id);
};

export const setEquippedArmour = (
  /** @type {string} */ userId,
  /** @type {string|null} */ armourId,
) => {
  const id = jid.fromUser(userId);
  if (!id) return null;

  getCharacter(id);
  statements.setEquippedArmour.run(armourId, id);
  return getCharacter(id);
};

export const setEquippedAccessory = (
  /** @type {string} */ userId,
  /** @type {string|null} */ accessoryId,
) => {
  const id = jid.fromUser(userId);
  if (!id) return null;

  getCharacter(id);
  statements.setEquippedAccessory.run(accessoryId, id);
  return getCharacter(id);
};

export const setCharacterClass = (
  /** @type {string} */ userId,
  /** @type {string|null} */ className,
) => {
  const id = jid.fromUser(userId);
  if (!id) return null;

  getCharacter(id);
  statements.setCharacterClass.run(className, id);
  return getCharacter(id);
};

export const recordMonsterDefeat = (/** @type {string} */ userId) => {
  const id = jid.fromUser(userId);
  if (!id) return;
  getCharacter(id);
  statements.recordMonsterDefeat.run(id);
};

export const toggleLevelUpSetting = (/** @type {string} */ userId) => {
  const id = jid.fromUser(userId);
  if (!id) return false;

  getCharacter(id);
  statements.toggleLevelUp.run(id);
  const updated = /** @type {CharacterDatabaseRow|undefined} */ (statements.getCharacter.get(id));
  return updated?.level_up_messages === 1;
};

export const getCombatLeaderboard = (/** @type {number} */ limit = 10) => {
  const rows = /** @type {CharacterDatabaseRow[]} */ (statements.getCombatLeaderboard.all(limit));
  return rows
    .map((char) => {
      const character = resolveCharacterWithGodmode(toServiceCharacter(char), char.user_id);
      if (!character) return null;
      return {
        ...character,
        name: char.name,
        battles_won: char.battles_won,
        battles_lost: char.battles_lost,
        monsters_defeated: char.monsters_defeated,
      };
    })
    .filter((character) => character !== null);
};

export const recordCombatResult = (
  /** @type {string} */ winnerId,
  /** @type {string} */ loserId,
  /** @type {number} */ purse = 0,
  /** @type {{
   *   wonItem?: { name: string, id: string },
   *   destroyedItem?: { name: string, id: string }
   * }} */ itemAction = {},
) => {
  const wId = jid.fromUser(winnerId);
  const lId = jid.fromUser(loserId);

  if (!wId || !lId) return;

  const combatTx = db.transaction(() => {
    statements.recordWin.run(wId);
    statements.recordLoss.run(lId);

    if (purse > 0) {
      statements.updateBalance.run(-purse, 0, lId);
      statements.updateBalance.run(purse, purse, wId);
      statements.logTransaction.run(lId, wId, purse, 'combat_bounty');
    }

    if (itemAction.wonItem) {
      statements.removeItem.run(1, lId, itemAction.wonItem.name);
      statements.removeItem.run(1, lId, itemAction.wonItem.id);
      statements.deleteEmptyItems.run();
      statements.setEquippedItem.run(null, lId);

      statements.addItem.run(wId, itemAction.wonItem.name, 1);
    } else if (itemAction.destroyedItem) {
      statements.removeItem.run(1, lId, itemAction.destroyedItem.name);
      statements.removeItem.run(1, lId, itemAction.destroyedItem.id);
      statements.deleteEmptyItems.run();
      statements.setEquippedItem.run(null, lId);
    }
  });

  combatTx();
};

export const claimPeriodicReward = (
  /** @type {string} */ userId,
  /** @type {'daily'|'weekly'|'monthly'|'yearly'} */ tier,
) => {
  const id = jid.fromUser(userId);
  if (!id) return;
  getCharacter(id);
  statements.updatePeriodicReward.run(
    tier,
    Date.now(),
    tier,
    Date.now(),
    tier,
    Date.now(),
    tier,
    Date.now(),
    id,
  );
};

/** @param {string} key */
export const getBotSetting = (key) => {
  const row = /** @type {{value:string}|undefined} */ (statements.getBotSetting.get(key));
  return row?.value ?? null;
};

/** @param {string} key @param {string} value */
export const setBotSetting = (key, value) => {
  statements.setBotSetting.run(key, value);
  return value;
};

export const getAdminOnlyGroups = () => {
  const rows = /** @type {Array<{group_jid:string}>} */ (statements.getAdminOnlyGroups.all());
  return rows.map((row) => row.group_jid);
};

/** @param {string} groupJid @param {boolean} enabled */
export const setGroupAdminOnly = (groupJid, enabled) => {
  if (enabled) {
    statements.setGroupAdminOnly.run(groupJid, 1);
  } else {
    statements.deleteGroupModeSetting.run(groupJid);
  }
};

export const clearAdminOnlyGroups = () => {
  statements.clearAdminOnlyGroups.run();
};

/*
 * Gracefully shuts down the database connection.
 * Database connections must be explicitly closed on process termination to flush
 * WAL checkpoints and prevent potential corruption from abrupt shutdowns.
 */
let databaseClosed = false;

const closeDatabase = () => {
  if (databaseClosed) return;
  databaseClosed = true;
  db.close();
};

process.on('exit', closeDatabase);

logger.info('💾 Database initialized');
