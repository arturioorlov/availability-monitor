"""Self-contained examples. All listing content here is synthetic."""

from datetime import date, datetime

import httpx
import pytest

from storagemon.adapters import get_adapter_class
from storagemon.adapters.base import SourceError, SourceLayoutChanged


class Offline:
    fetches = ()

    def get(self, url):
        raise AssertionError("unexpected network request")


def collect(name, documents, **params):
    adapter = get_adapter_class(name)("sample", {"documents": documents, **params})
    result = adapter.collect(Offline(), datetime(2025, 1, 1))
    assert result.fetches == []
    return result.facilities[0].listings


def test_site_categories_and_discounts():
    unit = {"id": "demo", "title": "Medium 5 m²", "availability": {"available": 0, "total": 4}, "price": 800}
    settings = {"sites": [{"id": "sample", "unitTypes": [unit]}]}
    campaign = {"campaign": {"promoCode": "demo", "categories": ["medium"], "discountAmount": 25}}
    obs, = collect("source_a", {"settings": settings, "campaign": campaign})
    assert (obs.status, obs.size_m2, obs.promo_price_nok) == ("waitlist", 5, 600)


def test_price_cell():
    html = """
    <div id="imPageRow_1"></div>
    <div id="imCell_1">Bod str 3,5 m² Pris kr 880</div>
    <div id="imCell_2"><img src="btn-utleid.png"></div>
    """
    obs, = collect("source_b", {"html": html})
    assert (obs.size_m2, obs.price_nok, obs.available) == (3.5, 880, False)


def test_facility_tree():
    site = {"facilityId": "sample", "sizes": [{"groupNameShort": "M"}]}
    units = {"sample": {"M": [{"identifier": "demo", "isHeated": True}]}}
    obs, = collect("source_c", {"facilities": [{"facilities": [site]}], "units": units})
    assert (obs.external_id, obs.category) == ("sample:demo", "indoor_heated")


def test_subscription_windows():
    products = [{"id": 1, "name": "Room 6 m2", "subscriptionProduct": True, "subscriptionMonthlyPrice": 800}]
    availability = {
        "storefront": {"1": {"product": {"productAvailability": 2}}},
        "empty_now_1d": {"1": {"product": {"productAvailability": 3}}},
    }
    obs, = collect("source_d", {"products": products, "availability": availability})
    assert (obs.price_nok, obs.available_count, obs.extra["pre_booked"]) == (800, 2, 1)


def test_duplicate_room():
    card = """
    <div class="source_e-bod-kort" data-bod-id="demo" data-storrelse="1,5" data-pris="420">
    <span class="source_e-bod-status-merke">Ledig</span></div>
    """
    obs, = collect("source_e", {"html": f'<div class="source_e-boder-grid">{card}{card}</div>'})
    assert (obs.available, obs.price_nok, obs.size_m2) == (True, 420, 1.5)


def test_reserve_date():
    html = """
    <div id="listing-spaces-available"><div class="listing-space">
      <div id="listing-space-size">2 m²</div>
      <button class="listing-space-button-reserve" data-availablefrom="03.02.2025"></button>
    </div></div>
    """
    obs, = collect("source_f", {"html": html})
    assert (obs.status, obs.available_from) == ("reserve_from", date(2025, 2, 3))


def test_text_catalogue():
    listing = {"external_id": "sample", "price_regex": r"Price (\d+)"}
    obs, = collect("source_g", {"html": "<main>Price 650</main>"}, listings=[listing])
    assert obs.price_nok == 650 and obs.available is None


def test_static_options():
    html = '<select name="size"><option>2,5 m²</option></select>'
    obs, = collect("source_h", {"html": html})
    assert (obs.size_m2, obs.status, obs.available) == (2.5, "listed", None)


@pytest.mark.parametrize("letter", "abcdefgh")
def test_missing_data_never_starts_a_request(letter):
    with pytest.raises(SourceError):
        collect(f"source_{letter}", {})


def test_invalid_page_is_not_a_sold_out_signal():
    with pytest.raises(SourceLayoutChanged):
        collect("source_b", {"html": "<body>Unexpected layout</body>"})


def test_public_url_is_explicit_and_only_fetched_once():
    class Stub:
        fetches = ()
        calls = []

        def get(self, url):
            self.calls.append(url)
            return httpx.Response(200, text='<select name="size"><option>5 m²</option></select>')

    url = "https://catalogue.example/listings"
    client = Stub()
    adapter = get_adapter_class("source_h")("sample", {"url": url})
    result = adapter.collect(client, datetime(2025, 1, 1))
    assert client.calls == [url]
    assert result.facilities[0].listings[0].size_m2 == 5
