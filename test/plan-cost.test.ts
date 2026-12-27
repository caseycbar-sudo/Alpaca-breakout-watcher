import { describe, expect, it } from "vitest";
import { planCostEstimate } from "../src/plan-cost";
const now = Date.parse("2026-12-28T15:01:00Z");
const plan = { record_kind:"trade_plan",order_state:"none",review_state:"reviewed",symbol:"AAA",entry_price:10,stop_price:9,target_price:12,size_dollars:40 };
const scan = { generated_at:"2026-12-28T15:00:00Z",arrived_via:"posted by the watcher",sources:{market_data:"IEX"},candidates:[{symbol:"AAA",spread_pct:.25}] };
describe("plan cost display, no gate changes",()=>{
  it("uses existing notional-cost model and explicit gap scenario",()=>{
    const m=planCostEstimate(plan,scan,now)!;
    expect(m).toMatchObject({state:"modeled",notional:40,hypothetical_shares:4,gross_stop_risk:4,modeled_round_trip_cost:.16,modeled_stop_loss:4.16,cost_share_of_risk_percent:4,illustrative_gap_percent_below_stop:2,observed_scan_spread:{percent:.25,source:"IEX",age_seconds:60}});
    expect(m.illustrative_gap_exit).toBeCloseTo(8.82);
    expect(m.illustrative_gap_loss).toBeCloseTo(4.88);
    expect(m.modeled_target_net).toBeCloseTo(7.84);
  });
  it("never adds observed spread to the cost model; missing and malformed inputs remain unknown",()=>{
    expect(planCostEstimate(plan,null,now)!.modeled_stop_loss).toBe(4.16);
    for(const patch of [{entry_price:0},{entry_price:null},{stop_price:10},{stop_price:-1},{size_dollars:null},{size_dollars:Infinity}]){
      const m=planCostEstimate({...plan,...patch},null,now)!;
      expect(m.state).toBe("unknown");
      expect(m.modeled_stop_loss).toBeNull();
      expect(m.cost_share_of_risk_percent).toBeNull();
    }
    expect(planCostEstimate(plan,null,now)!.observed_scan_spread).toBeNull();
  });
  it("refuses wrong, future, unzoned, synthetic, ambiguous and unavailable spread observations",()=>{
    for(const altered of [{...scan,generated_at:"2026-12-28T15:02:00Z"},{...scan,generated_at:"2026-12-28T15:00:00"},{...scan,arrived_via:"as synthetic preview test data"},{...scan,candidates:[{symbol:"BBB",spread_pct:1}]},{...scan,candidates:[{symbol:"AAA",spread_pct:null}]},{...scan,candidates:[...scan.candidates,...scan.candidates]}])
      expect(planCostEstimate(plan,altered,now)!.observed_scan_spread).toBeNull();
  });
  it("does not estimate a holding, executed, closed or declined plan",()=>{
    for(const patch of [{record_kind:"existing_holding"},{order_state:"filled"},{order_state:"closed"},{review_state:"declined"}])
      expect(planCostEstimate({...plan,...patch},scan,now)).toBeNull();
  });
});
