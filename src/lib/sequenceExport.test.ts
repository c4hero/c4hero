import { describe, expect, it } from 'vitest'
import { parseDSL } from '@/lib/dsl'
import { exportDynamicViewAsMermaid, exportDynamicViewAsPlantUml } from './sequenceExport'

const DSL = `
workspace "Checkout" {
  model {
    user = person "Customer"
    shop = softwareSystem "Shop" {
      spa = container "Web App"
      api = container "Order API"
      db = container "Orders DB"
      mailer = container "Mailer"
      user -> spa "Opens checkout"
      spa -> api "POST /orders" "HTTPS"
      api -> db "Persists order" "SQL"
      api -> mailer "Sends receipt" "AMQP" {
        properties {
          "c4hero.interactionStyle" "Asynchronous"
        }
      }
    }
  }
  views {
    dynamic shop "CheckoutFlow" "Order Checkout" {
      user -> spa "Submits cart: v1"
      spa -> api "Creates order"
      {
        api -> db "Writes order"
      }
      api -> mailer "Queues receipt"
      api -> spa "Returns confirmation"
    }
  }
}
`

describe('sequenceExport', () => {
  it('exports a dynamic view to Mermaid sequenceDiagram with actor, response, and par blocks', () => {
    const { workspace, errors } = parseDSL(DSL)
    expect(errors).toEqual([])
    const mermaid = exportDynamicViewAsMermaid(workspace, workspace.views.dynamicViews[0])

    expect(mermaid).toContain('sequenceDiagram')
    expect(mermaid).toContain('actor user as Customer')
    expect(mermaid).toContain('participant spa as Web App')
    expect(mermaid).toContain('user->>spa: 1. Submits cart; v1')
    expect(mermaid).toContain('spa->>api: 2. Creates order [HTTPS]')
    expect(mermaid).toContain('par Step 3')
    expect(mermaid).toContain('api->>db: 3. Writes order [SQL]')
    expect(mermaid).toContain('and')
    expect(mermaid).toContain('api-->>mailer: 3. Queues receipt [AMQP]')
    expect(mermaid).toContain('end')
    expect(mermaid).toContain('api-->>spa: 4. Returns confirmation [HTTPS]')
  })

  it('exports a dynamic view to PlantUML sequence diagram with par/else/end blocks', () => {
    const { workspace } = parseDSL(DSL)
    const puml = exportDynamicViewAsPlantUml(workspace, workspace.views.dynamicViews[0])

    expect(puml).toContain('@startuml')
    expect(puml).toContain('title Order Checkout')
    expect(puml).toContain('actor "Customer" as user')
    expect(puml).toContain('participant "Web App" as spa')
    expect(puml).toContain('user -> spa : 1. Submits cart: v1')
    expect(puml).toContain('par Step 3')
    expect(puml).toContain('  api -> db : 3. Writes order [SQL]')
    expect(puml).toContain('else')
    expect(puml).toContain('  api --> mailer : 3. Queues receipt [AMQP]')
    expect(puml).toContain('end')
    expect(puml).toContain('api --> spa : 4. Returns confirmation [HTTPS]')
    expect(puml).toContain('@enduml')
  })
})
