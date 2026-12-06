import { dateFilter, eventFilter, eventIdsFilter, idsFilter, row } from "../lib/filters.ts";
import { listAction } from "../lib/rows.ts";

export default listAction({
  key: "orders-list",
  title: "List orders",
  resource: "orders",
  nodeType: "Order",
  whereType: "OrderWhereInput",
  fields: `id purchasedAt quantity salesChannel fullPrice commission diceCommission total
    event { id name currency }
    fan { id firstName lastName email phoneNumber optInPartners }
    fees { category promoter dice }
    promoCode promoName promoDiscount promoType
    tickets {
      id code fullPrice commission diceCommission total claimedAt
      fees { category promoter dice }
      ticketType { id name }
      holder { id firstName lastName email phoneNumber optInPartners }
    }`,
  fieldsExample: "tickets { ticketType { name priceTiers { name } } }",
  filters: [
    eventIdsFilter,
    ...row(
      "purchased",
      dateFilter("purchasedAfter", "purchasedAt", "Purchased on or after"),
      dateFilter("purchasedBefore", "purchasedAt", "Purchased before", "lt"),
    ),
    {
      ...eventFilter,
      param: {
        ...eventFilter.param,
        advanced: true,
        hint:
          "Filter one event instead of using Event IDs above. Leave empty when Event IDs is set.",
      },
    },
    idsFilter,
  ],
});
