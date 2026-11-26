import {
  InsufficientFundsError,
  InvalidTransactionError,
  ValidationError,
} from '../core/errors.js';
import { container } from '../core/container.js';

/**
 * @typedef {{
 *   correlationId?: string, amount?: number, bonusMultiplier?: number, jobId?: string|null,
 *   minBet?: number, maxBet?: number, houseEdge?: number, marketRate?: number,
 *   shop?: Record<string, {price: number}>, includeDetails?: boolean,
 *   timeRange?: {start?: number, end?: number}|null,
 *   includeTransactions?: boolean, transactionLimit?: number
 * }} EconomyOptions
 * @typedef {{id: string, name: string, min: number, max: number, messages: string[]}} EconomyJob
 */

/** @param {unknown} value @returns {value is Record<string, unknown>} */
const isRecord = (value) => typeof value === 'object' && value !== null && !Array.isArray(value);

export class EconomyService {
  constructor() {
    this.userService = null;
    this.inventoryService = null;
    this.cache = null;
    this.logger = null;
    this.eventBus = null;
    this.configManager = null;
  }

  async initialize() {
    this.userService = container.resolve('userService');
    this.inventoryService = container.resolve('inventoryService');
    this.cache = container.resolve('cache');
    this.logger = container.resolve('logger');
    this.eventBus = container.resolve('eventBus');
    this.configManager = container.resolve('configManager');
  }

  /** @param {string} userId @param {EconomyOptions} [options] */
  async processDailyReward(userId, options = {}) {
    const { amount = 100, bonusMultiplier = 1 } = options;

    const cooldownKey = `daily:${userId}`;
    const lastDaily = await this.cache.get(cooldownKey);

    if (lastDaily) {
      const timeUntilReset = this.getTimeUntilNextDaily();
      throw new ValidationError('daily', lastDaily, `Daily reward available in ${timeUntilReset}`);
    }

    const user = await this.userService.getUserProfile(userId);

    if (user.balance < 0) {
      throw new InvalidTransactionError('negative balance', userId, { balance: user.balance });
    }

    const streak = await this.calculateDailyStreak(userId);
    const wealthBonus = user.totalEarned > 0 ? Math.min(user.totalEarned / 100000, 0.5) : 0;
    const finalAmount = Math.floor(amount * bonusMultiplier * (1 + streak * 0.1 + wealthBonus));

    const newBalance = await this.userService.addCoins(userId, finalAmount, 'daily');

    await this.cache.set(cooldownKey, Date.now(), 86400000); // 24 hours

    await this.eventBus.emitEvent('economy:daily:claimed', {
      userId,
      amount: finalAmount,
      streak,
      newBalance,
      timestamp: Date.now(),
    });

    this.logger.info('Daily reward claimed', {
      userId,
      amount: finalAmount,
      streak,
      newBalance,
      previousBalance: user.balance,
      correlationId: options.correlationId,
    });

    return {
      amount: finalAmount,
      streak,
      newBalance,
      nextAvailable: this.getNextDailyTime(),
    };
  }

  /** @param {string} userId @param {EconomyOptions} [options] */
  async processWork(userId, options = {}) {
    const { jobId = null } = options;

    const cooldownKey = `work:${userId}`;
    const lastWork = await this.cache.get(cooldownKey);
    const workCooldown = this.configManager.constant('WORK_COOLDOWN');
    if (typeof workCooldown !== 'number') throw new TypeError('WORK_COOLDOWN must be a number');

    if (lastWork !== null && typeof lastWork !== 'number') {
      throw new TypeError('Cached work timestamp must be a number');
    }
    if (lastWork && Date.now() - lastWork < workCooldown) {
      const timeUntilReset = this.formatTimeRemaining(workCooldown - (Date.now() - lastWork));
      throw new ValidationError('work', lastWork, `Work available in ${timeUntilReset}`);
    }

    const job = jobId ? this.getJobById(jobId) : this.getRandomJob();

    if (!job) {
      throw new ValidationError('work', jobId, 'Invalid job ID');
    }

    const earnings = Math.floor(Math.random() * (job.max - job.min + 1) + job.min);

    const newBalance = await this.userService.addCoins(userId, earnings, 'work');

    await this.cache.set(cooldownKey, Date.now(), workCooldown);

    await this.eventBus.emitEvent('economy:work:completed', {
      userId,
      job: job.name,
      earnings,
      newBalance,
      timestamp: Date.now(),
    });

    this.logger.info('Work completed', {
      userId,
      job: job.name,
      earnings,
      newBalance,
      correlationId: options.correlationId,
    });

    return {
      job: job.name,
      earnings,
      message: job.messages[Math.floor(Math.random() * job.messages.length)],
      newBalance,
      nextAvailable: new Date(Date.now() + workCooldown),
    };
  }

  /** @param {string} userId @param {number} betAmount @param {EconomyOptions} [options] */
  async processSlots(userId, betAmount, options = {}) {
    const { minBet = 10, maxBet = 1000, houseEdge = 0.05 } = options;

    if (betAmount < minBet || betAmount > maxBet) {
      throw new ValidationError('slots', betAmount, `Bet must be between ${minBet} and ${maxBet}`);
    }

    const user = await this.userService.getUserProfile(userId);

    if (user.balance < betAmount) {
      throw new InsufficientFundsError(userId, betAmount, user.balance);
    }

    await this.userService.removeCoins(userId, betAmount, 'slots_bet');

    const result = this.generateSlotsResult();
    const winAmount = this.calculateSlotsWin(betAmount, result, houseEdge);

    let finalBalance;
    if (winAmount > 0) {
      finalBalance = await this.userService.addCoins(userId, winAmount, 'slots_win');
    } else {
      const updatedUser = await this.userService.getUserProfile(userId);
      finalBalance = updatedUser.balance;
    }

    await this.eventBus.emitEvent('economy:slots:played', {
      userId,
      betAmount,
      result,
      winAmount,
      finalBalance,
      timestamp: Date.now(),
    });

    this.logger.info('Slots played', {
      userId,
      betAmount,
      result,
      winAmount,
      finalBalance,
      correlationId: options.correlationId,
    });

    return {
      betAmount,
      result,
      winAmount,
      finalBalance,
      profit: winAmount - betAmount,
    };
  }

  /** @param {string} userId @param {string} itemName @param {number} [quantity] @param {EconomyOptions} [options] */
  async processPurchase(userId, itemName, quantity = 1, options = {}) {
    const shop = options.shop || {};

    const item = shop[itemName];
    if (!item) {
      throw new ValidationError('purchase', itemName, 'Item not available in shop');
    }

    const totalCost = item.price * quantity;

    const user = await this.userService.getUserProfile(userId);

    if (user.balance < totalCost) {
      throw new InsufficientFundsError(userId, totalCost, user.balance);
    }

    await this.userService.removeCoins(userId, totalCost, 'purchase');

    await this.inventoryService.addItem(userId, itemName, quantity);

    const updatedUser = await this.userService.getUserProfile(userId);

    await this.eventBus.emitEvent('economy:item:purchased', {
      userId,
      itemName,
      quantity,
      totalCost,
      newBalance: updatedUser.balance,
      timestamp: Date.now(),
    });

    this.logger.info('Item purchased', {
      userId,
      itemName,
      quantity,
      totalCost,
      newBalance: updatedUser.balance,
      correlationId: options.correlationId,
    });

    return {
      itemName,
      quantity,
      totalCost,
      newBalance: updatedUser.balance,
    };
  }

  /** @param {string} userId @param {string} itemName @param {number} [quantity] @param {EconomyOptions} [options] */
  async processSale(userId, itemName, quantity = 1, options = {}) {
    const { marketRate = 0.5 } = options; // 50% of shop value

    const hasItem = await this.inventoryService.hasItem(userId, itemName, quantity);
    if (!hasItem) {
      throw new ValidationError('sale', itemName, 'You do not have enough of this item');
    }

    const shopItem = this.getShopItem(itemName);
    if (!shopItem) {
      throw new ValidationError('sale', itemName, 'Item cannot be sold');
    }

    const saleValue = Math.floor(shopItem.price * quantity * marketRate);

    await this.inventoryService.removeItem(userId, itemName, quantity);

    const newBalance = await this.userService.addCoins(userId, saleValue, 'sale');

    await this.eventBus.emitEvent('economy:item:sold', {
      userId,
      itemName,
      quantity,
      saleValue,
      newBalance,
      timestamp: Date.now(),
    });

    this.logger.info('Item sold', {
      userId,
      itemName,
      quantity,
      saleValue,
      newBalance,
      correlationId: options.correlationId,
    });

    return {
      itemName,
      quantity,
      saleValue,
      newBalance,
    };
  }

  /** @param {Pick<EconomyOptions, 'includeDetails'|'timeRange'>} [options] */
  async getEconomyStats(options = {}) {
    const { includeDetails = false, timeRange = null } = options;
    const cacheKey = 'economy:stats';

    const cachedStats = await this.cache.get(cacheKey);
    let stats;

    if (isRecord(cachedStats)) {
      stats = cachedStats;
    } else {
      const userStats = await this.userService.userRepository.getEconomyStats();
      const inventoryStats = await this.inventoryService.getInventoryStats();
      if (!isRecord(userStats)) throw new TypeError('Invalid economy statistics returned');

      stats = {
        ...userStats,
        inventory: inventoryStats,
        marketData: await this.getMarketData(),
        lastUpdated: Date.now(),
      };

      await this.cache.set(cacheKey, stats, 300000);
    }

    if (timeRange) {
      stats = this.filterStatsByTimeRange(stats, timeRange);
    }

    return includeDetails ? stats : this.summarizeStats(stats);
  }

  /** @param {string} userId @param {Pick<EconomyOptions, 'includeTransactions'|'transactionLimit'>} [options] */
  async getUserEconomySummary(userId, options = {}) {
    const { includeTransactions = false, transactionLimit = 10 } = options;

    const [profile, inventory] = await Promise.all([
      this.userService.getUserProfile(userId),
      this.inventoryService.getUserInventory(userId),
    ]);

    let transactions = null;
    if (includeTransactions) {
      transactions = await this.userService.userRepository.getTransactions(
        userId,
        transactionLimit,
      );
    }

    return {
      user: profile,
      inventory,
      transactions,
      totalWealth: profile.balance + profile.bank,
      rank: await this.userService.getUserRank(userId),
      lastActivity: await this.userService.getUserLastActive(userId),
    };
  }

  /** @param {string} userId @returns {Promise<number>} */
  async calculateDailyStreak(userId) {
    const streakKey = `daily:streak:${userId}`;
    const lastDaily = await this.cache.get(`daily:${userId}`);
    const yesterday = new Date();
    yesterday.setDate(yesterday.getDate() - 1);

    const cachedStreak = await this.cache.get(streakKey);
    if (cachedStreak !== null && typeof cachedStreak !== 'number') {
      throw new TypeError('Cached daily streak must be a number');
    }
    let streak = cachedStreak || 0;

    if (lastDaily && lastDaily < yesterday.getTime()) {
      streak = 0;
    }

    streak += 1;
    await this.cache.set(streakKey, streak, 86400000);

    return streak;
  }

  /** @param {string} jobId @returns {EconomyJob|undefined} */
  getJobById(jobId) {
    const jobs = this.configManager.constant('JOBS') || [];
    if (!Array.isArray(jobs)) throw new TypeError('JOBS configuration must be an array');
    return jobs.find(
      (/** @type {unknown} */ job) =>
        isRecord(job) &&
        typeof job['id'] === 'string' &&
        typeof job['name'] === 'string' &&
        typeof job['min'] === 'number' &&
        typeof job['max'] === 'number' &&
        Array.isArray(job['messages']) &&
        job['messages'].every((message) => typeof message === 'string') &&
        job['id'] === jobId,
    );
  }

  getRandomJob() {
    const jobs = this.configManager.constant('JOBS') || [];
    if (!Array.isArray(jobs)) throw new TypeError('JOBS configuration must be an array');
    const job = jobs[Math.floor(Math.random() * jobs.length)];
    if (
      isRecord(job) &&
      typeof job['id'] === 'string' &&
      typeof job['name'] === 'string' &&
      typeof job['min'] === 'number' &&
      typeof job['max'] === 'number' &&
      Array.isArray(job['messages']) &&
      job['messages'].every((message) => typeof message === 'string')
    ) {
      return /** @type {EconomyJob} */ (job);
    }
    return undefined;
  }

  generateSlotsResult() {
    const symbols = ['🍒', '🍋', '🍊', '🍇', '💎', '7️⃣'];
    const pickSymbol = () => symbols[Math.floor(Math.random() * symbols.length)] ?? '';
    const reels = [
      [pickSymbol(), pickSymbol(), pickSymbol()],
      [pickSymbol(), pickSymbol(), pickSymbol()],
      [pickSymbol(), pickSymbol(), pickSymbol()],
    ];

    return reels;
  }

  /** @param {number} betAmount @param {string[][]} result @param {number} houseEdge @returns {number} */
  calculateSlotsWin(betAmount, result, houseEdge) {
    /** @type {Record<string, number>} */
    const counts = {};
    for (const reel of result) {
      for (const symbol of reel) {
        counts[symbol] = (counts[symbol] || 0) + 1;
      }
    }

    let winAmount = 0;

    if (counts['💎'] === 3) {
      winAmount = Math.floor(betAmount * 10);
    } else if (counts['💎'] === 2) {
      winAmount = Math.floor(betAmount * 5);
    } else if ((counts['🍒'] ?? 0) >= 2 || (counts['🍋'] ?? 0) >= 2 || (counts['🍊'] ?? 0) >= 2) {
      winAmount = Math.floor(betAmount * 2);
    }

    return Math.floor(winAmount * (1 - houseEdge));
  }

  /** @param {string} itemName @returns {{price: number}|undefined} */
  getShopItem(itemName) {
    const shop = this.configManager.constant('SHOP_ITEMS') || {};
    if (!isRecord(shop)) throw new TypeError('SHOP_ITEMS configuration must be an object');
    const item = shop[itemName];
    if (isRecord(item) && typeof item['price'] === 'number') return { price: item['price'] };
    return undefined;
  }

  async getMarketData() {
    const cacheKey = 'economy:market';

    const cachedMarketData = await this.cache.get(cacheKey);
    let marketData;

    if (isRecord(cachedMarketData)) {
      marketData = cachedMarketData;
    } else {
      marketData = {
        topItems: await this.inventoryService.getTopItems(10),
        rareItems: await this.inventoryService.getRareItems(10),
        averagePrices: {},
        totalVolume: 0,
        lastUpdated: Date.now(),
      };

      await this.cache.set(cacheKey, marketData, 600000); // 10 minutes
    }

    return marketData;
  }

  /** @param {Record<string, unknown>} stats @param {{ start?: number; end?: number }} timeRange */
  filterStatsByTimeRange(stats, timeRange) {
    if (!timeRange.start && !timeRange.end) {
      return stats;
    }

    return {
      ...stats,
      filteredBy: {
        start: timeRange.start ?? null,
        end: timeRange.end ?? null,
      },
    };
  }

  /** @param {Record<string, unknown>} stats */
  summarizeStats(stats) {
    const totalUsers = typeof stats['total_users'] === 'number' ? stats['total_users'] : 0;
    const totalWealth = typeof stats['total_wealth'] === 'number' ? stats['total_wealth'] : 0;
    return {
      totalUsers,
      totalWealth,
      averageWealth: totalUsers > 0 ? Math.floor(totalWealth / totalUsers) : 0,
    };
  }

  getTimeUntilNextDaily() {
    const now = new Date();
    const tomorrow = new Date(now);
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(0, 0, 0, 0);

    const diff = tomorrow.getTime() - now.getTime();
    return this.formatTimeRemaining(diff);
  }

  getNextDailyTime() {
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(0, 0, 0, 0);
    return tomorrow;
  }

  /** @param {number} milliseconds @returns {string} */
  formatTimeRemaining(milliseconds) {
    const hours = Math.floor(milliseconds / (1000 * 60 * 60));
    const minutes = Math.floor((milliseconds % (1000 * 60 * 60)) / (1000 * 60));

    if (hours > 0) {
      return `${hours}h ${minutes}m`;
    } else {
      return `${minutes}m`;
    }
  }
}

container.singleton('economyService', () => new EconomyService());
