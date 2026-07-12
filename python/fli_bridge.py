#!/usr/bin/env python3
"""Line-delimited JSON bridge to the fli Google Flights client."""

from __future__ import annotations

import json
import sys
import uuid
from concurrent.futures import ThreadPoolExecutor
from threading import Lock
from typing import Any

from fli.core.builders import build_date_search_segments, build_flight_segments
from fli.models.airline import AIRLINE_NAMES
from fli.models import (
    Airline,
    Alliance,
    Airport,
    DateSearchFilters,
    FlightSearchFilters,
    MaxStops,
    PassengerInfo,
    SeatType,
    SortBy,
)
from fli.search import SearchDates, SearchFlights

CONTEXTS: dict[str, tuple[SearchFlights, FlightSearchFilters, tuple[Any, ...]]] = {}
CONTEXTS_LOCK = Lock()
METRO_AIRPORTS: dict[str, tuple[str, ...]] = {
    "LON": ("LHR", "LGW", "LCY", "STN", "LTN", "SEN"),
}


def airport(code: str) -> Airport:
    try:
        return Airport[code.upper()]
    except KeyError as error:
        raise ValueError(f"Unknown IATA airport code: {code}") from error


def airport_group(code: str) -> list[Airport]:
    return [airport(value) for value in METRO_AIRPORTS.get(code.upper(), (code,))]


def airport_groups(codes: list[str]) -> list[Airport]:
    return [value for code in codes for value in airport_group(code)]


def passengers(data: dict[str, Any]) -> PassengerInfo:
    value = data["passengers"]
    return PassengerInfo(
        adults=value["adults"],
        children=value["children"],
        infants_in_seat=value["infantsInSeat"],
        infants_on_lap=value["infantsOnLap"],
    )


def stops(value: int) -> MaxStops:
    return {
        0: MaxStops.NON_STOP,
        1: MaxStops.ONE_STOP_OR_FEWER,
        2: MaxStops.TWO_OR_FEWER_STOPS,
        3: MaxStops.ANY,
    }[value]


def airlines(values: list[str]) -> list[Airline] | None:
    if not values:
        return None
    try:
        return [Airline[value.upper()] for value in values]
    except KeyError as error:
        raise ValueError(f"Unknown airline IATA code: {error.args[0]}") from error


def alliances(values: list[str]) -> list[Alliance] | None:
    if not values:
        return None
    try:
        return [Alliance[value.upper()] for value in values]
    except KeyError as error:
        raise ValueError(f"Unknown alliance: {error.args[0]}") from error


def enum_code(value: Any) -> str:
    return str(value.name).removeprefix("_")


def airline_name(value: Any) -> str | None:
    return AIRLINE_NAMES.get(str(value.name))


def direction(result: Any) -> dict[str, Any]:
    return {
        "segments": [
            {
                "airline": enum_code(leg.airline),
                "airlineName": airline_name(leg.airline),
                "operatingAirline": (
                    enum_code(leg.operating_airline) if leg.operating_airline else None
                ),
                "operatingAirlineName": (
                    airline_name(leg.operating_airline)
                    if leg.operating_airline
                    else None
                ),
                "flightNumber": leg.flight_number,
                "operatingFlightNumber": leg.operating_flight_number,
                "origin": enum_code(leg.departure_airport),
                "originName": leg.departure_airport_name,
                "destination": enum_code(leg.arrival_airport),
                "destinationName": leg.arrival_airport_name,
                "departureTime": leg.departure_datetime.isoformat(),
                "arrivalTime": leg.arrival_datetime.isoformat(),
                "durationMinutes": leg.duration,
                "aircraft": leg.aircraft,
                "legroom": leg.legroom,
                "overnight": bool(leg.overnight),
            }
            for leg in result.legs
        ],
        "durationMinutes": result.duration,
        "stops": result.stops,
        "selfTransfer": bool(result.self_transfer),
        "mixedCabin": bool(result.mixed_cabin),
        "overnightLayover": any(layover.overnight for layover in (result.layovers or [])),
    }


def discover(data: dict[str, Any]) -> list[dict[str, Any]]:
    segments, trip_type = build_date_search_segments(
        airport_groups(data["origins"]),
        airport_groups(data["destinations"]),
        data["startDate"],
        trip_duration=data["stayNights"],
        is_round_trip=True,
    )
    filters = DateSearchFilters(
        trip_type=trip_type,
        passenger_info=passengers(data),
        flight_segments=segments,
        stops=stops(data["maxStops"]),
        seat_type=SeatType[data["cabin"]],
        from_date=data["startDate"],
        to_date=data["endDate"],
        duration=data["stayNights"],
        airlines=airlines(data["airlineFilters"]["include"]),
        airlines_exclude=airlines(data["airlineFilters"]["exclude"]),
        alliances=alliances(data["allianceFilters"]["include"]),
        alliances_exclude=alliances(data["allianceFilters"]["exclude"]),
    )
    results = SearchDates().search(
        filters,
        currency=data["currency"],
        language=data["language"],
        country=data["country"],
    )
    return [
        {
            "departure": item.date[0].strftime("%Y-%m-%d"),
            "return": item.date[1].strftime("%Y-%m-%d"),
            "price": item.price,
            "currency": item.currency or data["currency"],
        }
        for item in (results or [])
        if len(item.date) == 2
    ]


def search(data: dict[str, Any]) -> list[dict[str, Any]]:
    segments, trip_type = build_flight_segments(
        airport_groups(data["origins"]),
        airport_groups(data["destinations"]),
        data["departure"],
        data["return"],
    )
    filters = FlightSearchFilters(
        trip_type=trip_type,
        passenger_info=passengers(data),
        flight_segments=segments,
        stops=stops(data["maxStops"]),
        seat_type=SeatType[data["cabin"]],
        sort_by=SortBy.CHEAPEST,
        show_all_results=True,
        airlines=airlines(data["airlineFilters"]["include"]),
        airlines_exclude=airlines(data["airlineFilters"]["exclude"]),
        alliances=alliances(data["allianceFilters"]["include"]),
        alliances_exclude=alliances(data["allianceFilters"]["exclude"]),
    )
    client = SearchFlights()
    results = client.search(
        filters,
        top_n=data["maxResults"],
        currency=data["currency"],
        language=data["language"],
        country=data["country"],
    )
    output: list[dict[str, Any]] = []
    for result in results or []:
        raw = tuple(result) if isinstance(result, (list, tuple)) else (result,)
        if not raw:
            continue
        reference = str(uuid.uuid4())
        with CONTEXTS_LOCK:
            CONTEXTS[reference] = (client, filters, raw)
        # Return-leg rows carry the aggregate price for the selected round-trip
        # combination; outbound rows only carry the initial "from" price.
        displayed_price = raw[-1].price
        output.append(
            {
                "directions": [direction(item) for item in raw],
                "displayedPrice": displayed_price,
                "currency": raw[-1].currency or data["currency"],
                "bookingUrl": client.build_flight_booking_url(
                    raw,
                    currency=data["currency"],
                    language=data["language"],
                    country=data["country"],
                ),
                "providerReference": reference,
            }
        )
    return output


def verify(data: dict[str, Any]) -> list[dict[str, Any]]:
    reference = data["providerReference"]
    with CONTEXTS_LOCK:
        context = CONTEXTS.pop(reference, None)
    if context is None:
        raise ValueError("Provider search context has expired")
    client, filters, raw = context
    options = client.get_booking_options(raw, filters, currency=data["currency"])
    return [
        {
            "seller": option.vendor_name or option.vendor_code or "Unknown seller",
            "price": option.price,
            "currency": option.currency or data["currency"],
            "fareName": option.fare_name,
            "bookingUrl": option.booking_url or option.google_click_url,
            "airlineDirect": option.is_airline_direct,
            "status": "resolved",
        }
        for option in options
        if option.price is not None
    ]


def discard(data: dict[str, Any]) -> int:
    removed = 0
    with CONTEXTS_LOCK:
        for reference in data["providerReferences"]:
            if CONTEXTS.pop(reference, None) is not None:
                removed += 1
    return removed


def dispatch(method: str, data: dict[str, Any]) -> Any:
    if method == "discover":
        return discover(data)
    if method == "search":
        return search(data)
    if method == "verify":
        return verify(data)
    if method == "discard":
        return discard(data)
    raise ValueError(f"Unknown method: {method}")


def handle_request(request: dict[str, Any], output_lock: Lock) -> None:
    try:
        response = {
            "id": request["id"],
            "result": dispatch(request["method"], request["data"]),
        }
    except Exception as error:
        response = {
            "id": request.get("id"),
            "error": f"{type(error).__name__}: {error}",
        }
    with output_lock:
        print(json.dumps(response), flush=True)


def main() -> None:
    output_lock = Lock()
    with ThreadPoolExecutor(max_workers=10) as executor:
        for line in sys.stdin:
            try:
                request = json.loads(line)
            except Exception as error:
                with output_lock:
                    print(
                        json.dumps(
                            {
                                "id": None,
                                "error": f"{type(error).__name__}: {error}",
                            }
                        ),
                        flush=True,
                    )
                continue
            executor.submit(handle_request, request, output_lock)


if __name__ == "__main__":
    main()
