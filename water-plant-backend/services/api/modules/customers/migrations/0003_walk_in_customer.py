from django.db import migrations, models


class Migration(migrations.Migration):
    """One hidden "Walk-in" record per business carries guest counter sales.

    Guests never get their own record. The walk-in record is excluded from customer search and
    cannot hold credit, bottles or advance money (enforced in the sale command)."""

    dependencies = [
        ("customers", "0002_initial"),
    ]

    operations = [
        migrations.AddField(
            model_name="customer",
            name="is_walk_in",
            field=models.BooleanField(default=False, editable=False),
        ),
        migrations.AddConstraint(
            model_name="customer",
            constraint=models.UniqueConstraint(
                condition=models.Q(("is_walk_in", True)), fields=("business",), name="customer_one_walk_in"
            ),
        ),
    ]
