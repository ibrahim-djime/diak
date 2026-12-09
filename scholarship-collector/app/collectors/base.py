from abc import ABC, abstractmethod


class BaseCollector(ABC):

    def __init__(self, source):
        self.source = source

    @abstractmethod
    def collect(self):
        raise NotImplementedError