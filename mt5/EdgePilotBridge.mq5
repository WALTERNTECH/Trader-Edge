//+------------------------------------------------------------------+
//|                                              EdgePilotBridge.mq5 |
//| Connects this MT5 terminal to EdgePilot.                         |
//|                                                                  |
//| EdgePilot reads your saved edges on every closed bar and decides |
//| when all your conditions line up. This EA is its hands on this   |
//| account: it sends the closed bars EdgePilot asks for, sizes each |
//| order from your risk and the stop distance with this broker's    |
//| own tick values, places it, moves stops, takes partials, closes  |
//| positions when told, and reports the account, open positions and|
//| every closed trade back so they are journaled automatically.     |
//|                                                                  |
//| Setup:                                                           |
//|  1. Tools > Options > Expert Advisors: tick "Allow algorithmic   |
//|     trading" and "Allow WebRequest for listed URL", and add the  |
//|     EdgePilot address below to the list.                         |
//|  2. Drag this EA onto any ONE chart. Paste your bridge token.    |
//|  3. Make sure the Algo Trading button in the toolbar is green.   |
//|  4. Keep the terminal running (a VPS keeps it on 24/5).          |
//+------------------------------------------------------------------+
#property copyright "EdgePilot"
#property version   "1.00"
#property description "Runs your EdgePilot edges on this account and journals every trade."

#include <Trade/Trade.mqh>

input string InpServer = "https://YOUR-EDGEPILOT-ADDRESS"; // EdgePilot address
input string InpToken = "";                                 // Bridge token from EdgePilot
input int    InpPollSeconds = 3;                            // Seconds between calls
input int    InpSlippagePoints = 30;                        // Maximum slippage, points

#define EP_MAGIC 880088
#define EP_DONE_KEEP 300
#define EP_MAX_FEEDS 60

CTrade   g_trade;
string   g_results = "";        // results not yet delivered
bool     g_sendSymbols = false;
int      g_poll = 3;
datetime g_lastCall = 0;
datetime g_dealsFrom = 0;       // server time of the newest closed deal already delivered
datetime g_dealsPending = 0;
string   g_done[];              // command ids already carried out
int      g_doneNext = 0;
string   g_lotError = "";

// Charts EdgePilot reads. Times are UTC open times of the newest bar already delivered.
string   g_feedSym[];
string   g_feedTf[];
int      g_feedCount[];
datetime g_feedSent[];
datetime g_feedPending[];
int      g_feeds = 0;

//+------------------------------------------------------------------+
int OnInit()
  {
   if(StringLen(InpToken) < 20)
     {
      Alert("EdgePilot: paste the bridge token from EdgePilot > Connect MT5 into this EA's inputs.");
      return(INIT_PARAMETERS_INCORRECT);
     }
   g_trade.SetExpertMagicNumber(EP_MAGIC);
   g_trade.SetDeviationInPoints(InpSlippagePoints);
   g_poll = (int)MathMax(1, InpPollSeconds);
   ArrayResize(g_done, EP_DONE_KEEP);
   ArrayResize(g_feedSym, EP_MAX_FEEDS);
   ArrayResize(g_feedTf, EP_MAX_FEEDS);
   ArrayResize(g_feedCount, EP_MAX_FEEDS);
   ArrayResize(g_feedSent, EP_MAX_FEEDS);
   ArrayResize(g_feedPending, EP_MAX_FEEDS);
   if(GlobalVariableCheck(GvName()))
      g_dealsFrom = (datetime)GlobalVariableGet(GvName());
   if(g_dealsFrom == 0)
      g_dealsFrom = TimeTradeServer() - 30 * 86400; // first run: journal the last 30 days
   EventSetTimer(1);
   Sync();
   return(INIT_SUCCEEDED);
  }

//+------------------------------------------------------------------+
void OnDeinit(const int reason)
  {
   EventKillTimer();
   Comment("");
  }

//+------------------------------------------------------------------+
void OnTimer()
  {
   if(TimeLocal() - g_lastCall >= g_poll)
      Sync();
  }

//+------------------------------------------------------------------+
//| A position opening or closing is reported without waiting        |
//+------------------------------------------------------------------+
void OnTradeTransaction(const MqlTradeTransaction &trans, const MqlTradeRequest &request, const MqlTradeResult &result)
  {
   if(trans.type == TRADE_TRANSACTION_DEAL_ADD)
      g_lastCall = 0;
  }

//+------------------------------------------------------------------+
string GvName()
  {
   return("EP_deals_" + IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN)));
  }

//+------------------------------------------------------------------+
//| One call to EdgePilot: send state, read commands                 |
//+------------------------------------------------------------------+
void Sync()
  {
   g_lastCall = TimeLocal();
   string body = BuildBody();
   char data[];
   char reply[];
   string replyHeaders;
   int n = StringToCharArray(body, data, 0, WHOLE_ARRAY, CP_UTF8);
   if(n > 0)
      ArrayResize(data, n - 1); // drop the terminating NUL
   string headers = "Content-Type: application/json\r\nAuthorization: Bearer " + InpToken + "\r\n";
   ResetLastError();
   int code = WebRequest("POST", InpServer + "/api/bridge/sync", headers, 20000, data, reply, replyHeaders);
   if(code == -1)
     {
      int err = GetLastError();
      if(err == 4014)
         Comment("EdgePilot: add ", InpServer, " under Tools > Options > Expert Advisors > Allow WebRequest for listed URL");
      else
         Comment("EdgePilot: cannot reach ", InpServer, " (error ", err, "). Retrying.");
      return; // keep results and bars for the next call
     }
   string text = CharArrayToString(reply, 0, WHOLE_ARRAY, CP_UTF8);
   if(code != 200)
     {
      Comment("EdgePilot: server answered ", code, ": ", text);
      if(code == 400)
        {
         // A body the server refuses would be refused forever; start clean.
         g_results = "";
         for(int i = 0; i < g_feeds; i++)
            g_feedSent[i] = g_feedPending[i];
        }
      return;
     }
   // Delivered.
   g_results = "";
   g_sendSymbols = false;
   for(int i = 0; i < g_feeds; i++)
      if(g_feedPending[i] > g_feedSent[i])
         g_feedSent[i] = g_feedPending[i];
   if(g_dealsPending > g_dealsFrom)
     {
      g_dealsFrom = g_dealsPending;
      GlobalVariableSet(GvName(), (double)g_dealsFrom);
     }
   Handle(text);
  }

//+------------------------------------------------------------------+
string BuildBody()
  {
   bool allowed = (bool)TerminalInfoInteger(TERMINAL_TRADE_ALLOWED) && (bool)MQLInfoInteger(MQL_TRADE_ALLOWED) && (bool)AccountInfoInteger(ACCOUNT_TRADE_EXPERT);
   string s = "{\"v\":1";
   s += ",\"login\":" + IntegerToString(AccountInfoInteger(ACCOUNT_LOGIN));
   s += ",\"server\":" + Q(AccountInfoString(ACCOUNT_SERVER));
   s += ",\"company\":" + Q(AccountInfoString(ACCOUNT_COMPANY));
   s += ",\"currency\":" + Q(AccountInfoString(ACCOUNT_CURRENCY));
   s += ",\"balance\":" + D(AccountInfoDouble(ACCOUNT_BALANCE), 2);
   s += ",\"equity\":" + D(AccountInfoDouble(ACCOUNT_EQUITY), 2);
   s += ",\"margin\":" + D(AccountInfoDouble(ACCOUNT_MARGIN), 2);
   s += ",\"free_margin\":" + D(AccountInfoDouble(ACCOUNT_MARGIN_FREE), 2);
   s += ",\"leverage\":" + IntegerToString(AccountInfoInteger(ACCOUNT_LEVERAGE));
   s += ",\"gmt_offset\":" + IntegerToString(GmtOffset());
   s += ",\"trade_allowed\":" + (allowed ? "true" : "false");
   if(g_sendSymbols)
      s += ",\"symbols\":" + SymbolsJson();
   s += ",\"quotes\":" + QuotesJson();
   s += ",\"positions\":" + PositionsJson();
   s += ",\"deals\":" + DealsJson();
   s += ",\"results\":[" + g_results + "]";
   s += ",\"bars\":" + BarsJson();
   s += "}";
   return(s);
  }

//+------------------------------------------------------------------+
//| Server time minus UTC, rounded to 15 minutes                     |
//+------------------------------------------------------------------+
int GmtOffset()
  {
   long diff = (long)TimeTradeServer() - (long)TimeGMT();
   return((int)(MathRound(diff / 900.0) * 900));
  }

//+------------------------------------------------------------------+
string Q(const string v)
  {
   string s = v;
   StringReplace(s, "\\", "\\\\");
   StringReplace(s, "\"", "\\\"");
   StringReplace(s, "\r", " ");
   StringReplace(s, "\n", " ");
   StringReplace(s, "\t", " ");
   return("\"" + s + "\"");
  }

//+------------------------------------------------------------------+
string D(const double x, const int digits)
  {
   if(!MathIsValidNumber(x))
      return("0");
   return(DoubleToString(x, digits));
  }

//+------------------------------------------------------------------+
ENUM_TIMEFRAMES TfPeriod(const string tf)
  {
   if(tf == "M1")
      return(PERIOD_M1);
   if(tf == "M5")
      return(PERIOD_M5);
   if(tf == "M15")
      return(PERIOD_M15);
   if(tf == "M30")
      return(PERIOD_M30);
   if(tf == "H1")
      return(PERIOD_H1);
   if(tf == "H4")
      return(PERIOD_H4);
   return(PERIOD_D1);
  }

//+------------------------------------------------------------------+
string SymbolsJson()
  {
   string s = "[";
   int total = SymbolsTotal(false);
   for(int i = 0; i < total && i < 5000; i++)
     {
      if(i > 0)
         s += ",";
      s += Q(SymbolName(i, false));
     }
   return(s + "]");
  }

//+------------------------------------------------------------------+
//| Price, point size and spread of every symbol EdgePilot reads     |
//+------------------------------------------------------------------+
string QuotesJson()
  {
   string s = "[";
   int n = 0;
   for(int i = 0; i < g_feeds; i++)
     {
      bool dup = false;
      for(int j = 0; j < i; j++)
         if(g_feedSym[j] == g_feedSym[i])
           {
            dup = true;
            break;
           }
      if(dup)
         continue;
      string sym = g_feedSym[i];
      MqlTick tick;
      if(!SymbolInfoTick(sym, tick) || tick.bid <= 0)
         continue;
      int dg = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
      if(n > 0)
         s += ",";
      n++;
      s += "{\"symbol\":" + Q(sym);
      s += ",\"bid\":" + D(tick.bid, dg);
      s += ",\"ask\":" + D(tick.ask, dg);
      s += ",\"point\":" + D(SymbolInfoDouble(sym, SYMBOL_POINT), 10);
      s += ",\"digits\":" + IntegerToString(dg);
      s += ",\"spread\":" + IntegerToString(SymbolInfoInteger(sym, SYMBOL_SPREAD));
      s += "}";
     }
   return(s + "]");
  }

//+------------------------------------------------------------------+
string PositionsJson()
  {
   string s = "[";
   int n = 0;
   int off = GmtOffset();
   for(int i = PositionsTotal() - 1; i >= 0; i--)
     {
      ulong ticket = PositionGetTicket(i);
      if(ticket == 0)
         continue;
      string sym = PositionGetString(POSITION_SYMBOL);
      int dg = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
      bool buy = (PositionGetInteger(POSITION_TYPE) == POSITION_TYPE_BUY);
      if(n > 0)
         s += ",";
      n++;
      s += "{\"ticket\":\"" + IntegerToString((long)ticket) + "\"";
      s += ",\"symbol\":" + Q(sym);
      s += ",\"side\":\"" + (buy ? "buy" : "sell") + "\"";
      s += ",\"volume\":" + D(PositionGetDouble(POSITION_VOLUME), 3);
      s += ",\"open_time\":" + IntegerToString((long)PositionGetInteger(POSITION_TIME) - off);
      s += ",\"open_price\":" + D(PositionGetDouble(POSITION_PRICE_OPEN), dg);
      s += ",\"sl\":" + D(PositionGetDouble(POSITION_SL), dg);
      s += ",\"tp\":" + D(PositionGetDouble(POSITION_TP), dg);
      s += ",\"price\":" + D(PositionGetDouble(POSITION_PRICE_CURRENT), dg);
      s += ",\"profit\":" + D(PositionGetDouble(POSITION_PROFIT), 2);
      s += ",\"swap\":" + D(PositionGetDouble(POSITION_SWAP), 2);
      s += ",\"magic\":" + IntegerToString(PositionGetInteger(POSITION_MAGIC));
      s += ",\"comment\":" + Q(PositionGetString(POSITION_COMMENT));
      s += "}";
     }
   return(s + "]");
  }

//+------------------------------------------------------------------+
//| Positions fully closed since the last delivered deal              |
//+------------------------------------------------------------------+
string DealsJson()
  {
   g_dealsPending = g_dealsFrom;
   if(!HistorySelect(g_dealsFrom + 1, TimeTradeServer() + 3600))
      return("[]");
   ulong ids[];
   int total = HistoryDealsTotal();
   for(int i = 0; i < total; i++)
     {
      ulong d = HistoryDealGetTicket(i);
      if(d == 0)
         continue;
      long entry = HistoryDealGetInteger(d, DEAL_ENTRY);
      if(entry != DEAL_ENTRY_OUT && entry != DEAL_ENTRY_OUT_BY)
         continue;
      ulong pid = (ulong)HistoryDealGetInteger(d, DEAL_POSITION_ID);
      datetime t = (datetime)HistoryDealGetInteger(d, DEAL_TIME);
      if(PositionSelectByTicket(pid))
         continue; // partly closed: report once it is all closed
      if(t > g_dealsPending)
         g_dealsPending = t;
      bool seen = false;
      for(int j = 0; j < ArraySize(ids); j++)
         if(ids[j] == pid)
           {
            seen = true;
            break;
           }
      if(!seen)
        {
         int m = ArraySize(ids);
         ArrayResize(ids, m + 1);
         ids[m] = pid;
        }
     }
   string s = "[";
   int n = 0;
   for(int k = 0; k < ArraySize(ids) && k < 300; k++)
     {
      string one = ClosedPositionJson(ids[k]);
      if(one == "")
         continue;
      if(n > 0)
         s += ",";
      n++;
      s += one;
     }
   return(s + "]");
  }

//+------------------------------------------------------------------+
string ClosedPositionJson(const ulong pid)
  {
   if(!HistorySelectByPosition(pid))
      return("");
   string sym = "";
   int side = -1;
   double inVol = 0, inPx = 0, outVol = 0, outPxSum = 0, profit = 0, comm = 0, swap = 0, firstSl = 0;
   datetime inTime = 0, outTime = 0;
   int total = HistoryDealsTotal();
   for(int i = 0; i < total; i++)
     {
      ulong d = HistoryDealGetTicket(i);
      if(d == 0)
         continue;
      long entry = HistoryDealGetInteger(d, DEAL_ENTRY);
      double vol = HistoryDealGetDouble(d, DEAL_VOLUME);
      double px = HistoryDealGetDouble(d, DEAL_PRICE);
      profit += HistoryDealGetDouble(d, DEAL_PROFIT);
      comm += HistoryDealGetDouble(d, DEAL_COMMISSION);
      swap += HistoryDealGetDouble(d, DEAL_SWAP);
      if(entry == DEAL_ENTRY_IN)
        {
         sym = HistoryDealGetString(d, DEAL_SYMBOL);
         side = (HistoryDealGetInteger(d, DEAL_TYPE) == DEAL_TYPE_BUY) ? 0 : 1;
         if(inVol + vol > 0)
            inPx = (inPx * inVol + px * vol) / (inVol + vol);
         inVol += vol;
         if(inTime == 0)
            inTime = (datetime)HistoryDealGetInteger(d, DEAL_TIME);
         if(firstSl == 0)
            firstSl = HistoryDealGetDouble(d, DEAL_SL);
        }
      else
         if(entry == DEAL_ENTRY_OUT || entry == DEAL_ENTRY_OUT_BY)
           {
            outPxSum += px * vol;
            outVol += vol;
            outTime = (datetime)HistoryDealGetInteger(d, DEAL_TIME);
           }
     }
   if(side < 0 || outVol <= 0)
      return("");
   int dg = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
   int off = GmtOffset();
   string s = "{\"ticket\":\"" + IntegerToString((long)pid) + "\"";
   s += ",\"symbol\":" + Q(sym);
   s += ",\"side\":\"" + (side == 0 ? "buy" : "sell") + "\"";
   s += ",\"volume\":" + D(inVol, 3);
   s += ",\"open_time\":" + IntegerToString((long)inTime - off);
   s += ",\"open_price\":" + D(inPx, dg);
   s += ",\"close_time\":" + IntegerToString((long)outTime - off);
   s += ",\"close_price\":" + D(outPxSum / outVol, dg);
   if(firstSl > 0)
      s += ",\"sl\":" + D(firstSl, dg);
   s += ",\"profit\":" + D(profit, 2);
   s += ",\"commission\":" + D(comm, 2);
   s += ",\"swap\":" + D(swap, 2);
   s += "}";
   return(s);
  }

//+------------------------------------------------------------------+
//| Newly closed bars of every chart EdgePilot reads, times in UTC   |
//+------------------------------------------------------------------+
string BarsJson()
  {
   string s = "[";
   int n = 0;
   int off = GmtOffset();
   for(int i = 0; i < g_feeds; i++)
     {
      g_feedPending[i] = g_feedSent[i];
      string sym = g_feedSym[i];
      ENUM_TIMEFRAMES period = TfPeriod(g_feedTf[i]);
      SymbolSelect(sym, true);
      // Has a new bar closed since the last one delivered? (bar 1 = newest closed bar)
      datetime newest = iTime(sym, period, 1);
      if(newest == 0)
         continue; // history still loading; ask again next call
      if(g_feedSent[i] > 0 && (newest - off) <= g_feedSent[i])
         continue;
      int want = g_feedSent[i] == 0 ? g_feedCount[i] : 60;
      MqlRates r[];
      ArraySetAsSeries(r, false);
      int got = CopyRates(sym, period, 1, want, r);
      if(got <= 0)
         continue;
      int dg = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
      string one = "{\"symbol\":" + Q(sym) + ",\"tf\":" + Q(g_feedTf[i]) + ",\"rates\":[";
      int k = 0;
      datetime last = g_feedSent[i];
      for(int j = 0; j < got; j++)
        {
         datetime tu = r[j].time - off;
         if(g_feedSent[i] > 0 && tu <= g_feedSent[i] - PeriodSeconds(period))
            continue; // already delivered (resend the last one in case it changed)
         if(k > 0)
            one += ",";
         k++;
         one += "[" + IntegerToString((long)tu) + "," + D(r[j].open, dg) + "," + D(r[j].high, dg) + "," + D(r[j].low, dg) + "," + D(r[j].close, dg) + "]";
         if(tu > last)
            last = tu;
        }
      one += "]}";
      if(k == 0)
         continue;
      if(n > 0)
         s += ",";
      n++;
      s += one;
      g_feedPending[i] = last;
      if(StringLen(s) > 1500000)
         break; // very first sync of many charts: the rest follow on the next call
     }
   return(s + "]");
  }

//+------------------------------------------------------------------+
//| Commands from EdgePilot                                          |
//+------------------------------------------------------------------+
void Handle(const string text)
  {
   string lines[];
   int n = StringSplit(text, '\n', lines);
   string fSym[];
   string fTf[];
   int fCount[];
   int nf = 0;
   bool sawFeeds = false;
   ArrayResize(fSym, EP_MAX_FEEDS);
   ArrayResize(fTf, EP_MAX_FEEDS);
   ArrayResize(fCount, EP_MAX_FEEDS);
   for(int i = 0; i < n; i++)
     {
      string line = lines[i];
      StringTrimLeft(line);
      StringTrimRight(line);
      if(line == "")
         continue;
      string f[];
      int k = StringSplit(line, '|', f);
      if(k < 1)
         continue;
      if(f[0] == "OK")
        {
         sawFeeds = true;
         if(k >= 3)
            g_poll = (int)MathMax(1, StringToInteger(f[2]));
         Comment("EdgePilot: connected - ", TimeToString(TimeLocal(), TIME_SECONDS), " - ", PositionsTotal(), " open");
        }
      else
         if(f[0] == "SYMBOLS")
            g_sendSymbols = true;
         else
            if(f[0] == "FEED" && k >= 4 && nf < EP_MAX_FEEDS)
              {
               fSym[nf] = f[1];
               fTf[nf] = f[2];
               fCount[nf] = (int)MathMin(3000, MathMax(50, StringToInteger(f[3])));
               nf++;
              }
            else
               if(f[0] == "OPEN" && k >= 10)
                  DoOpen(f[1], f[2], f[3] == "BUY", f[4] == "L", StringToDouble(f[5]), StringToDouble(f[6]), StringToDouble(f[7]), (datetime)StringToInteger(f[8]), f[9]);
               else
                  if(f[0] == "MODIFY" && k >= 5)
                     DoModify(f[1], (ulong)StringToInteger(f[2]), StringToDouble(f[3]), StringToDouble(f[4]));
                  else
                     if(f[0] == "CLOSE" && k >= 4)
                        DoClose(f[1], (ulong)StringToInteger(f[2]), StringToDouble(f[3]));
                     else
                        if(f[0] == "ERR")
                           Print("EdgePilot: ", line);
     }
   if(sawFeeds)
      SetFeeds(fSym, fTf, fCount, nf);
  }

//+------------------------------------------------------------------+
//| Replace the feed list, keeping what was already delivered        |
//+------------------------------------------------------------------+
void SetFeeds(string &sym[], string &tf[], int &count[], const int nf)
  {
   datetime keep[];
   ArrayResize(keep, nf);
   for(int i = 0; i < nf; i++)
     {
      keep[i] = 0;
      for(int j = 0; j < g_feeds; j++)
         if(g_feedSym[j] == sym[i] && g_feedTf[j] == tf[i])
           {
            // Asked for more history than before: send the full run again.
            keep[i] = count[i] > g_feedCount[j] ? 0 : g_feedSent[j];
            break;
           }
     }
   for(int i = 0; i < nf; i++)
     {
      g_feedSym[i] = sym[i];
      g_feedTf[i] = tf[i];
      g_feedCount[i] = count[i];
      g_feedSent[i] = keep[i];
      g_feedPending[i] = keep[i];
     }
   g_feeds = nf;
  }

//+------------------------------------------------------------------+
bool IsDone(const string id)
  {
   for(int i = 0; i < EP_DONE_KEEP; i++)
      if(g_done[i] == id)
         return(true);
   return(false);
  }

//+------------------------------------------------------------------+
void MarkDone(const string id)
  {
   g_done[g_doneNext] = id;
   g_doneNext = (g_doneNext + 1) % EP_DONE_KEEP;
  }

//+------------------------------------------------------------------+
void Result(const string id, const bool ok, const ulong ticket, const double price, const double vol, const double sl, const double tp, const int rc, const string err)
  {
   string s = "{\"id\":" + Q(id) + ",\"ok\":" + (ok ? "true" : "false");
   if(ticket > 0)
      s += ",\"ticket\":\"" + IntegerToString((long)ticket) + "\"";
   s += ",\"price\":" + D(price, 8);
   s += ",\"volume\":" + D(vol, 3);
   s += ",\"sl\":" + D(sl, 8);
   s += ",\"tp\":" + D(tp, 8);
   s += ",\"retcode\":" + IntegerToString(rc);
   if(err != "")
      s += ",\"error\":" + Q(err);
   s += "}";
   if(g_results != "")
      g_results += ",";
   g_results += s;
   Print("EdgePilot: ", s);
  }

//+------------------------------------------------------------------+
double NormalizeLots(const string sym, double lots)
  {
   double step = SymbolInfoDouble(sym, SYMBOL_VOLUME_STEP);
   double vmin = SymbolInfoDouble(sym, SYMBOL_VOLUME_MIN);
   double vmax = SymbolInfoDouble(sym, SYMBOL_VOLUME_MAX);
   if(step <= 0)
      step = 0.01;
   lots = MathFloor(lots / step + 1e-9) * step;
   if(lots > vmax)
      lots = vmax;
   if(lots < vmin)
      return(0);
   int stepDigits = (int)MathMax(0, MathCeil(-MathLog10(step) - 1e-9));
   return(NormalizeDouble(lots, stepDigits));
  }

//+------------------------------------------------------------------+
//| Lots that lose riskPct of the balance if the stop is hit          |
//+------------------------------------------------------------------+
double LotsForRisk(const string sym, const bool buy, const double price, const double slDist, const double riskPct)
  {
   double riskMoney = AccountInfoDouble(ACCOUNT_BALANCE) * riskPct / 100.0;
   double pnl = 0;
   double exitPx = buy ? price - slDist : price + slDist;
   ENUM_ORDER_TYPE type = buy ? ORDER_TYPE_BUY : ORDER_TYPE_SELL;
   if(!OrderCalcProfit(type, sym, 1.0, price, exitPx, pnl) || pnl >= 0)
     {
      double tv = SymbolInfoDouble(sym, SYMBOL_TRADE_TICK_VALUE_LOSS);
      double ts = SymbolInfoDouble(sym, SYMBOL_TRADE_TICK_SIZE);
      if(tv <= 0 || ts <= 0)
        {
         g_lotError = "cannot value the stop for " + sym;
         return(0);
        }
      pnl = -(slDist / ts) * tv;
     }
   double perLot = -pnl;
   double vmin = SymbolInfoDouble(sym, SYMBOL_VOLUME_MIN);
   double lots = NormalizeLots(sym, riskMoney / perLot);
   if(lots <= 0)
     {
      // The smallest lot risks more than asked: allow up to half again, otherwise refuse.
      if(vmin * perLot <= riskMoney * 1.5)
         return(vmin);
      g_lotError = StringFormat("risk %.2f is below one minimum lot (%.2f lots would risk %.2f)", riskMoney, vmin, vmin * perLot);
      return(0);
     }
   return(lots);
  }

//+------------------------------------------------------------------+
void DoOpen(const string id, const string sym, const bool buy, const bool fixedLots, const double riskValue, const double slDist, const double tpDist, const datetime expiresUtc, const string comment)
  {
   if(IsDone(id))
      return;
   MarkDone(id);
   if(TimeGMT() > expiresUtc)
     {
      Result(id, false, 0, 0, 0, 0, 0, 0, "expired before it reached the terminal");
      return;
     }
   if(!SymbolSelect(sym, true))
     {
      Result(id, false, 0, 0, 0, 0, 0, 0, "symbol not available: " + sym);
      return;
     }
   MqlTick tick;
   if(!SymbolInfoTick(sym, tick) || tick.bid <= 0)
     {
      Result(id, false, 0, 0, 0, 0, 0, 0, "no price for " + sym);
      return;
     }
   int dg = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
   double point = SymbolInfoDouble(sym, SYMBOL_POINT);
   double minDist = (double)SymbolInfoInteger(sym, SYMBOL_TRADE_STOPS_LEVEL) * point;
   if(slDist <= minDist)
     {
      Result(id, false, 0, 0, 0, 0, 0, 0, StringFormat("stop distance %.5f is inside the broker's minimum %.5f", slDist, minDist));
      return;
     }
   double price = buy ? tick.ask : tick.bid;
   double lots = fixedLots ? NormalizeLots(sym, riskValue) : LotsForRisk(sym, buy, price, slDist, riskValue);
   if(lots <= 0)
     {
      Result(id, false, 0, 0, 0, 0, 0, 0, fixedLots ? "lot size is below this symbol's minimum" : g_lotError);
      return;
     }
   double sl = NormalizeDouble(buy ? price - slDist : price + slDist, dg);
   double tp = tpDist > 0 ? NormalizeDouble(buy ? price + tpDist : price - tpDist, dg) : 0;
   g_trade.SetTypeFillingBySymbol(sym);
   bool ok = buy ? g_trade.Buy(lots, sym, 0, sl, tp, comment) : g_trade.Sell(lots, sym, 0, sl, tp, comment);
   uint rc = g_trade.ResultRetcode();
   if(!ok || (rc != TRADE_RETCODE_DONE && rc != TRADE_RETCODE_DONE_PARTIAL && rc != TRADE_RETCODE_PLACED))
     {
      Result(id, false, 0, 0, 0, 0, 0, (int)rc, g_trade.ResultRetcodeDescription());
      return;
     }
   ulong deal = g_trade.ResultDeal();
   ulong pos = g_trade.ResultOrder();
   if(deal > 0 && HistoryDealSelect(deal))
      pos = (ulong)HistoryDealGetInteger(deal, DEAL_POSITION_ID);
   double fill = g_trade.ResultPrice();
   double vol = g_trade.ResultVolume();
   if(PositionSelectByTicket(pos))
     {
      if(fill <= 0)
         fill = PositionGetDouble(POSITION_PRICE_OPEN);
      // Re-anchor the stop and target on the actual fill.
      double sl2 = NormalizeDouble(buy ? fill - slDist : fill + slDist, dg);
      double tp2 = tpDist > 0 ? NormalizeDouble(buy ? fill + tpDist : fill - tpDist, dg) : 0;
      if(MathAbs(sl2 - sl) >= point || MathAbs(tp2 - tp) >= point)
         if(g_trade.PositionModify(pos, sl2, tp2))
           {
            sl = sl2;
            tp = tp2;
           }
     }
   Result(id, true, pos, fill, vol, sl, tp, (int)rc, "");
  }

//+------------------------------------------------------------------+
void DoModify(const string id, const ulong ticket, const double sl, const double tp)
  {
   if(IsDone(id))
      return;
   MarkDone(id);
   if(!PositionSelectByTicket(ticket))
     {
      Result(id, false, ticket, 0, 0, 0, 0, 0, "position is not open");
      return;
     }
   string sym = PositionGetString(POSITION_SYMBOL);
   int dg = (int)SymbolInfoInteger(sym, SYMBOL_DIGITS);
   double newSl = sl > 0 ? NormalizeDouble(sl, dg) : PositionGetDouble(POSITION_SL);
   double newTp = tp > 0 ? NormalizeDouble(tp, dg) : PositionGetDouble(POSITION_TP);
   bool ok = g_trade.PositionModify(ticket, newSl, newTp);
   uint rc = g_trade.ResultRetcode();
   bool done = ok && (rc == TRADE_RETCODE_DONE || rc == TRADE_RETCODE_NO_CHANGES);
   Result(id, done, ticket, 0, 0, newSl, newTp, (int)rc, done ? "" : g_trade.ResultRetcodeDescription());
  }

//+------------------------------------------------------------------+
//| Close all of a position, or part of it (volume > 0)               |
//+------------------------------------------------------------------+
void DoClose(const string id, const ulong ticket, const double volume)
  {
   if(IsDone(id))
      return;
   MarkDone(id);
   if(!PositionSelectByTicket(ticket))
     {
      Result(id, true, ticket, 0, 0, 0, 0, 0, "");
      return;
     }
   string sym = PositionGetString(POSITION_SYMBOL);
   double have = PositionGetDouble(POSITION_VOLUME);
   bool ok;
   if(volume > 0 && volume < have)
     {
      double part = NormalizeLots(sym, volume);
      if(part <= 0 || part >= have)
        {
         Result(id, false, ticket, 0, 0, 0, 0, 0, "the part to close is below this symbol's minimum lot");
         return;
        }
      ok = g_trade.PositionClosePartial(ticket, part, InpSlippagePoints);
     }
   else
      ok = g_trade.PositionClose(ticket, InpSlippagePoints);
   uint rc = g_trade.ResultRetcode();
   bool done = ok && (rc == TRADE_RETCODE_DONE || rc == TRADE_RETCODE_DONE_PARTIAL || rc == TRADE_RETCODE_PLACED);
   Result(id, done, ticket, g_trade.ResultPrice(), g_trade.ResultVolume(), 0, 0, (int)rc, done ? "" : g_trade.ResultRetcodeDescription());
  }
//+------------------------------------------------------------------+
