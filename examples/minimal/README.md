# Availability monitor

Compare complete snapshots from two input formats. A table adapter accepts rows with unit, size and an optional note. A catalog adapter accepts a mapping of codes to area and label. Both convert to the same listing type.

Run `python -B monitor.py` to print a sample journal. Run `python -B -m unittest -v` for tests. Requires Python 3.10 or later.

The first successful batch establishes a baseline. An unsuccessful poll is represented by `None`. An empty list is a complete observation. Removal requires two successive complete observations without the listing. An item returning sooner cancels the pending removal. Sequence numbers must increase within a source.

The normalization functions are extracted from a monitoring project. The adapters and the in-memory event model are simplified examples on synthetic records. Create one monitor per independent source. Availability changes alone cannot establish demand or sales.
