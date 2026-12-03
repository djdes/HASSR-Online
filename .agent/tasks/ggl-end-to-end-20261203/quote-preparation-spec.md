# Frozen refinement: basket quote before paid approval

Frozen before basket changes. The observed GGL UI selects an article into a campaign basket, then sends a separate `/searchSites/buy` request. `/articles/attach/...` is a chooser, not order submission. To obtain the exact final price, one reversible basket-add may prepare the specified site/article/anchor, only after confirming campaign 884931's basket is empty. Do not clear, buy or overwrite other basket contents. Read back the full basket tuple and price/options before requesting approval of the concrete paid action. If preparation is abandoned, remove only the verified tuple created by this probe.

This refines AC6's free pre-approval operations; paid submission and webmaster messaging still require the approval specified there. No `/searchSites/buy` request is permitted in the quote probe.
