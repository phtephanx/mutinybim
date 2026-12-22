# Review a rooftop unit in Building Automation

Start a fresh Showcase with `npm run demo`. Choose **Trades → Building Automation → Connect → Systems** and select **RTU-1**. Open a sheet from the drawing card, or enter an unused starting number such as 301 and select **Generate five sheets**. A single undo removes the new set. Repeating a complete set reuses it. A collision or a partial set stops the operation before any drawing is created.

| Showcase | What to review |
| --- | --- |
| BA-101 | Follow outdoor, return, relief, supply and exhaust air. Trace ZTS-1 to DDC-1 and compare the fan request with independent proof. |
| BA-102 | Review occupancy, start, staging, shutdown, protection, recovery and air balance. |
| BA-103 | Check alarm delays, reset behavior and the fan failure trace. Compare the offline scenarios with the separate field register. |
| BA-104 | Compare each proposed terminal, BACnet object and trend with the controls submittal. |
| BA-105 | Read the air state at each numbered point, from a saved EnergyPlus run, and the EnergyPlus object behind each section. |
| BA-201 to BA-205 | The same set for RTU-81: electric heat, hot gas reheat, a ceiling plenum return and the unit's own controller. |

Each 36 × 24 inch sheet has a live detail view. The seven working schedules expose the points, airflow, proof, sequence, BACnet map, alarms and commissioning records. Sheets and schedules use the same unit and controller links.

## Run the examples

Run these from the repository root on the synthetic Showcase fixture.

```sh
npm run example -- rtu-controls --showcase
npm run example -- rtu-drawings --showcase
```

The [controls example](../../../packages/bim-script/examples/rtu-controls.ts) reports the design and a simulated fan failure without changing the model by default. The [drawing example](../../../packages/bim-script/examples/rtu-drawings.ts) previews BA-301 through BA-305. The [script reference](../../reference/script-kit/automation.md) covers review, configuration, simulation, drawing generation and recording observed results.

## Check the design assumptions

RTU-1 is a single control zone with DX cooling and gas heating. ZTS-1 in room 104 serves as the control sensor. Check comfort in the other rooms separately. The [Showcase equipment definition](../../../packages/bim-first-party/src/seed/showcase-parts.ts) identifies a nominal six-ton Trane Precedent YHK072 candidate. Equipment release remains on hold pending design-day sensible and latent capacity, fan duty, options, clearances and interface review. See the manufacturer's [Precedent controller guide](https://support.trane.com/hc/en-us/articles/15455235169677-Precedent-Symbio-700-controller-Application-Guide) for the factory control interface.

The example uses a steady-state air balance with no net transfer or infiltration. Nine outlets deliver 2,000 CFM. Four grilles return 1,070 CFM from the first floor and 630 CFM from the second. EF-1 exhausts 300 CFM. Outdoor air is part of supply. Relief equals outdoor air less exhaust, and recirculation equals return less relief.

| Example mode | Supply CFM | Outdoor CFM | Exhaust CFM | Relief CFM | Recirculated CFM |
| --- | ---: | ---: | ---: | ---: | ---: |
| Occupied minimum | 2,000 | 400 | 300 | 100 | 1,600 |
| CO₂ boost | 2,000 | 700 | 300 | 400 | 1,300 |
| Full economizer | 2,000 | 2,000 | 300 | 1,700 | 0 |

The [operating values](../../../packages/bim-pack-mechanical/src/automation/policies.ts) are example assumptions requiring licensed review. Verify ventilation, pressure, transfer paths and relief capacity for the actual design. For a worked alarm check, run `oa-tracking` in the [offline scenarios](../../../packages/bim-pack-mechanical/src/automation/scenarios.ts). At 450 CFM the occupied minimum is met. With a 700 CFM boost target, the tracking alarm activates after 60 seconds outside the 20 CFM band. Recovery to 680 CFM clears it.

DDC-1 proposes requests to the unit. The factory controller retains final output and protection authority. The example assigns BACnet device 1001 on BAS-01 to the project controller. Reconcile the proposed objects, write priorities, contacts and stations with the approved submittals. No live devices are queried or commanded.

The [starter sequence](../../../packages/bim-pack-mechanical/src/sequence/starter.ts) writes a step for each thing the unit has, and the test plan follows its steps. See [ASHRAE Guideline 36 scope](https://tpc.ashrae.org/?cmtKey=d536fedd-5057-4fc6-be3a-808233902f4c) for context. The example makes no claim of standards compliance. The offline scenarios cannot fill in any field check. Record the witness, date, observation and result separately under **Analyze → Field tests**. Review prior observations after a design change and repeat checks marked for retest.
