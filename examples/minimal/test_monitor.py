import unittest
from monitor import Monitor, catalog, table


class Cases(unittest.TestCase):
    def setUp(self):
        self.feed = Monitor()
        self.a = table([{"unit":"A","size":"1,5","note":" FIRST   offer "}])
        self.assertEqual(self.feed.observe(1,self.a),[])

    def test_formats(self):
        self.assertEqual(self.a, catalog({"A":{"area":1.5,"label":"first offer"}}))

    def test_failed_poll_never_removes(self):
        self.feed.observe(2,None)
        self.feed.observe(3,[])
        self.feed.observe(4,None)
        self.assertIn("A", self.feed.current)
        self.assertEqual(self.feed.observe(5,[]),[(5,"A","removed")])
        self.assertEqual(self.feed.observe(6,self.a),[(6,"A","added")])

    def test_reappears_before_confirmation(self):
        self.feed.observe(2,[])
        self.feed.observe(3,self.a)
        self.feed.observe(4,[])
        self.assertEqual(self.feed.journal,[])

    def test_atomic_batch(self):
        with self.assertRaises(ValueError):
            self.feed.observe(2,self.a+self.a)
        self.assertEqual(self.feed.last,1)
        for bad in (True, "inf", None, -1, 0):
            with self.assertRaises(ValueError):
                catalog({"A":{"area":bad}})

    def test_replay(self):
        rows = catalog({"A":{"area":"2.5"}})
        self.assertEqual(self.feed.observe(2,rows),[(2,"A","changed")])
        self.assertEqual(self.feed.observe(2,rows),[])
        self.assertEqual(self.feed.observe(1,self.a),[])
        self.assertEqual(len(self.feed.journal),1)
