import { Wallet } from "../models/Wallet.js";
import { Candle } from "../models/Candle.js";
import { ASSETS, SYMBOLS, baseAsset } from "../config/env.js";
import { costCents } from "../lib/money.js";

// pricesByAsset = { BTC: 6432112, ... } in cents per coin

export async function getPortfolio(userId, pricesByAsset) {
  const wallet = await Wallet.findOne({ userId }).lean();

  if (!wallet) return null;

  const positions = ASSETS.map((asset) => {
    const units = wallet.holdings?.[asset] ?? 0;
    const priceCents = pricesByAsset[asset] ?? null;

    const valueCents =
      priceCents !== null && units ? costCents(units, priceCents) : 0;

    return {
      asset,
      units,
      priceCents,
      valueCents,
    };
  });

  const holdingsValue = positions.reduce((sum, p) => sum + p.valueCents, 0);

  const totalValueCents = wallet.cashCents + holdingsValue;
  const pnlCents = totalValueCents - wallet.depositedCents;

  const pnlPct =
    wallet.depositedCents > 0
      ? Number(((pnlCents / wallet.depositedCents) * 100).toFixed(2))
      : 0;

  return {
    cashCents: wallet.cashCents,
    depositedCents: wallet.depositedCents,
    positions,
    totalValueCents,
    pnlCents,
    pnlPct,
  };
}

// Ranks every wallet by return percentage using MongoDB aggregation.

export async function getLeaderboard(pricesByAsset, limit = 20) {
  const holdingsValue = ASSETS.map((asset) => ({
    $divide: [
      {
        $multiply: [
          { $ifNull: [`$holdings.${asset}`, 0] },
          pricesByAsset[asset] ?? 0,
        ],
      },
      1e8,
    ],
  }));

  return Wallet.aggregate([
    // Only users who have deposited money
    {
      $match: {
        depositedCents: { $gt: 0 },
      },
    },

    // Calculate total portfolio value
    {
      $addFields: {
        valueCents: {
          $round: [
            {
              $add: ["$cashCents", ...holdingsValue],
            },
            0,
          ],
        },
      },
    },

    // Calculate profit/loss
    {
      $addFields: {
        pnlCents: {
          $subtract: ["$valueCents", "$depositedCents"],
        },
      },
    },

    // Calculate return percentage
    {
      $addFields: {
        returnPct: {
          $round: [
            {
              $multiply: [
                {
                  $divide: ["$pnlCents", "$depositedCents"],
                },
                100,
              ],
            },
            2,
          ],
        },
      },
    },

    // Sort highest returns first
    {
      $sort: {
        returnPct: -1,
      },
    },

    // Return only top users
    {
      $limit: limit,
    },

    // Fetch user details
    {
      $lookup: {
        from: "users",
        localField: "userId",
        foreignField: "_id",
        pipeline: [
          {
            $project: {
              name: 1,
            },
          },
        ],
        as: "user",
      },
    },

    {
      $unwind: "$user",
    },

    // Return only required fields
    {
      $project: {
        _id: 0,
        name: "$user.name",
        valueCents: 1,
        pnlCents: 1,
        returnPct: 1,
      },
    },
  ]);
}

// Buy-and-hold returns over the last N days using 1-hour candles.

export async function getBuyAndHoldReturns(pricesByAsset, days = 7) {
  const since = new Date(Date.now() - days * 24 * 3600 * 1000);

  const out = {};

  for (const symbol of SYMBOLS) {
    const asset = baseAsset(symbol);

    const start = await Candle.findOne({
      symbol,
      interval: "1h",
      openTime: { $gte: since },
    })
      .sort({ openTime: 1 })
      .select("o")
      .lean();

    const now = pricesByAsset[asset];

    out[asset] =
      start && start.o > 0 && now != null
        ? Number((((now - start.o) / start.o) * 100).toFixed(2))
        : null;
  }

  return out;
}
