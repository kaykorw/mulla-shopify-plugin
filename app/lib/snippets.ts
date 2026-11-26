/**
 * Liquid for the Order confirmation email (Settings → Notifications → Order confirmation).
 * Matches any payment method with "Mulla" in its name, like the app does, plus the shop's custom
 * name ({{GATEWAY}}, replaced before showing it).
 */
export const EMAIL_SNIPPET = `{% if financial_status == "pending" %}
  {% assign mulla_gateway = "{{GATEWAY}}" %}
  {% for transaction in transactions %}
    {% if transaction.gateway_display_name contains "Mulla" or transaction.gateway_display_name == mulla_gateway %}
      <p>Your order is waiting for payment.
        <a href="{{ order_status_url }}">Pay with Mulla</a>
        to complete it.</p>
      {% break %}
    {% endif %}
  {% endfor %}
{% endif %}`;
