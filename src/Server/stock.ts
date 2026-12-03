import type { IncomingMessage } from "node:http";

export interface StockBar {
	t: string; // Timestamp
	o: number; // Open
	h: number; // High
	l: number; // Low
	c: number; // Close
	v: number; // Volume
}

export interface CompanyInfo {
	symbol: string;
	name: string;
	sector: string;
	expiresAt: number;
	bars?: StockBar[];
}

interface StockDataCached {
	data: { [symbol: string]: CompanyInfo };
	expiresAt: number;
}

const globalCache: { [symbol: string]: CompanyInfo } = {};

type StockType = "fortune500" | "fortune100";

const stockDataCache: Partial<Record<StockType, StockDataCached>> = {};

const SP500_CSV_URL = "https://raw.githubusercontent.com/datasets/s-and-p-500-companies/main/data/constituents.csv";

const SP100_CSV_URL = "https://gist.githubusercontent.com/dylanroy/4c228cdd8eda526a5c7c4894cfd21846/raw/sp100.csv";

function getNextMidnightTimestamp(): number {
	const nextMidnight = new Date();
	nextMidnight.setHours(24, 0, 0, 0); // Sets to 00:00:00.000 of the following day
	return nextMidnight.getTime();
}

export const GetStockData = async (req: IncomingMessage, _requestBody: string | null) => {
	const midnightTimestamp = getNextMidnightTimestamp();
	console.log("Received API request", req.url);
	if (req.url === "/server/stock/fortune500/" || req.url === "/server/stock/fortune100/") {
		const type: StockType = req.url === "/server/stock/fortune500/" ? "fortune500" : "fortune100";

		const cached = stockDataCache[type];
		if (cached && Date.now() < cached.expiresAt) {
			return JSON.stringify(cached.data);
		}

		try {
			const data = await FetchFortuneStocks(type);
			stockDataCache[type] = {
				data,
				expiresAt: midnightTimestamp,
			};
			return JSON.stringify(data);
		} catch (err) {
			return JSON.stringify({
				error: err instanceof Error ? err.message : "Failed to fetch stocks",
			});
		}
	}
	return JSON.stringify({ error: "Invalid endpoint" });
};

export async function FetchFortuneStocks(
	type: StockType,
	signal?: AbortSignal,
): Promise<{ [symbol: string]: CompanyInfo }> {
	const expiresAt = getNextMidnightTimestamp();
	const url = type === "fortune500" ? SP500_CSV_URL : SP100_CSV_URL;

	const csvRes = await fetch(url, { signal });
	if (!csvRes.ok) {
		throw new Error(`Failed to load constituent tickers: ${csvRes.status}`);
	}
	const csvText = await csvRes.text();

	const lines = csvText.trim().split(/\r?\n/);
	if (lines.length < 2) return {};

	// Detect column positions dynamically across both CSV schemas
	const headers = lines[0].split(",").map((h) => h.replace(/^"|"$/g, "").trim().toLowerCase());

	const symbolIdx = headers.findIndex((h) => h === "symbol" || h === "ticker");
	const nameIdx = headers.findIndex((h) => h === "security" || h === "name" || h === "company_name");
	const sectorIdx = headers.findIndex((h) => h.includes("sector"));

	const data: { [symbol: string]: CompanyInfo } = {};

	lines.slice(1).forEach((line) => {
		// Split on commas outside double quotes so "Block, Inc." stays intact
		const cols = line.split(/,(?=(?:(?:[^"]*"){2})*[^"]*$)/).map((c) => c.replace(/^"|"$/g, "").trim());

		if (symbolIdx >= 0 && nameIdx >= 0 && sectorIdx >= 0) {
			const symbol = cols[symbolIdx];
			const name = cols[nameIdx];
			const sector = cols[sectorIdx];
			let bars: StockBar[] | undefined = undefined;
			if (globalCache[symbol] && globalCache[symbol].bars && Date.now() < globalCache[symbol].expiresAt) {
				bars = globalCache[symbol].bars;
			}
			if (symbol && name && sector) {
				data[symbol] = { symbol, name, sector, expiresAt, bars };
				globalCache[symbol] = data[symbol];
			}
		}
	});

	return data;
}
